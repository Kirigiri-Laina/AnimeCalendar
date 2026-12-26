//! 只缓存 Bangumi 公开封面。图片单独存放，清理缓存不触及个人记录。
use crate::database::{connect, sqlite, Result, Storage};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{Client, Url};
use rusqlite::{params, Connection, OptionalExtension};
use tauri::State;

const MAX_IMAGE: usize = 2 * 1024 * 1024;
const MB: u64 = 1024 * 1024;
pub struct Policy {
    limit: u64,
    epoch: u64,
}
impl Default for Policy {
    fn default() -> Self {
        Self {
            limit: 256 * MB,
            epoch: 0,
        }
    }
}

fn db(storage: &Storage) -> Result<Connection> {
    let path = storage.file("covers.db")?;
    let db = connect(&path)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS images(url TEXT PRIMARY KEY, data BLOB NOT NULL, touched INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS recently_used ON images(touched);").map_err(sqlite)?;
    Ok(db)
}

fn allowed(url: &str) -> bool {
    let Ok(u) = Url::parse(url) else { return false };
    u.scheme() == "https"
        && u.host_str() == Some("lain.bgm.tv")
        && u.port().is_none()
        && u.username().is_empty()
        && u.password().is_none()
        && u.query().is_none()
        && u.fragment().is_none()
        && u.path().contains("/pic/cover/")
        && u.path().len() < 240
        && (u.path().starts_with("/pic/cover/") || u.path().starts_with("/r/"))
        && u.path()
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/._-".contains(&b))
}

fn encode(bytes: &[u8]) -> Result<String> {
    let mime = if bytes.starts_with(&[255, 216, 255]) {
        "jpeg"
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        return Err("Invalid cover".into());
    };
    Ok(format!(
        "data:image/{mime};base64,{}",
        STANDARD.encode(bytes)
    ))
}

fn totals(db: &Connection) -> Result<(u64, u64)> {
    db.query_row(
        "SELECT COALESCE(sum(length(data)),0),count(*) FROM images",
        [],
        |r| Ok((r.get::<_, i64>(0)? as u64, r.get::<_, i64>(1)? as u64)),
    )
    .map_err(sqlite)
}
pub fn usage(storage: &Storage) -> Result<(u64, u64)> {
    totals(&db(storage)?)
}

fn prune(db: &Connection, limit: u64) -> Result<()> {
    if totals(db)?.0 > limit {
        db.execute("DELETE FROM images WHERE rowid IN
            (SELECT rowid FROM (SELECT rowid, sum(length(data)) OVER (ORDER BY touched DESC,rowid DESC) AS bytes FROM images) WHERE bytes>?1)",[limit as i64]).map_err(sqlite)?;
    }
    Ok(())
}
fn cached(db: &Connection, url: &str) -> Result<Option<Vec<u8>>> {
    db.query_row("UPDATE images SET touched=CAST(unixepoch('subsec')*1000 AS INTEGER) WHERE url=?1 RETURNING data",[url],|r|r.get(0)).optional().map_err(sqlite)
}
fn store(db: &mut Connection, url: &str, bytes: &[u8], limit: u64) -> Result<()> {
    let tx = db.transaction().map_err(sqlite)?;
    tx.execute("INSERT OR REPLACE INTO images(url,data,touched) VALUES(?1,?2,CAST(unixepoch('subsec')*1000 AS INTEGER))",params![url,bytes]).map_err(sqlite)?;
    prune(&tx, limit)?;
    tx.commit().map_err(sqlite)
}

#[tauri::command]
pub fn cover_policy(storage: State<'_, Storage>, limit: u64, clear: bool) -> Result<()> {
    if ![0, 64, 128, 256, 512, 1024].contains(&limit) {
        return Err("Invalid image limit".into());
    }
    let mut policy = storage.cache.lock().map_err(|_| "Cover cache busy")?;
    let db = db(&storage)?;
    let compact = clear || policy.limit > limit * MB || totals(&db)?.0 > limit * MB;
    policy.limit = limit * MB;
    policy.epoch += 1;
    prune(&db, if clear { 0 } else { policy.limit })?;
    if compact {
        db.execute_batch("VACUUM;").map_err(sqlite)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn cover_image(
    storage: State<'_, Storage>,
    client: State<'_, Client>,
    url: String,
) -> Result<String> {
    if !allowed(&url) {
        return Err("Unsupported cover URL".into());
    }
    let epoch = storage.cache.lock().map_err(|_| "Cover cache busy")?.epoch;
    let _permit = storage
        .covers
        .acquire()
        .await
        .map_err(|_| "Cover cache busy")?;
    if let Some(bytes) = cached(&db(&storage)?, &url)? {
        if let Ok(data) = encode(&bytes) {
            return Ok(data);
        }
    }
    let mut res = client
        .get(&url)
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Cover unavailable")?;
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| "Cover unavailable")? {
        if bytes.len() + chunk.len() > MAX_IMAGE {
            return Err("Large cover".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let data = encode(&bytes)?;
    let policy = storage.cache.lock().map_err(|_| "Cover cache busy")?;
    if policy.epoch == epoch && policy.limit > 0 {
        if let Ok(mut local) = db(&storage) {
            let _ = store(&mut local, &url, &bytes, policy.limit);
        }
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filters_and_lru() {
        assert!(allowed(
            "https://lain.bgm.tv/r/200/pic/cover/l/ab/12/619074.jpg"
        ));
        assert!(!allowed("https://example.com/pic/cover/a.jpg"));
        assert!(!allowed("https://lain.bgm.tv/pic/user/l/ab/12.png"));
        assert!(encode(b"<html>").is_err());
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::new(dir.path().to_owned());
        let mut db = db(&storage).unwrap();
        store(&mut db, "a", b"abc", 6).unwrap();
        store(&mut db, "b", b"def", 6).unwrap();
        db.execute("UPDATE images SET touched=0 WHERE url='b'", [])
            .unwrap();
        store(&mut db, "c", b"ghi", 6).unwrap();
        assert_eq!(totals(&db).unwrap(), (6, 2));
        assert!(cached(&db, "b").unwrap().is_none());
        assert_eq!(cached(&db, "a").unwrap().unwrap(), b"abc");
        prune(&db, 0).unwrap();
        assert_eq!(totals(&db).unwrap(), (0, 0));
    }
}
