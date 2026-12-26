use crate::database::{connect, sqlite, Result as LocalResult, Storage};
use reqwest::Client;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use tauri::{AppHandle, State};

const ROOT: &str =
    "https://raw.githubusercontent.com/Kirigiri-Laina/BangumiTimetable/main/public/data/";
const MAX_BYTES: usize = 5_000_000;

fn supported(name: &str) -> bool {
    if matches!(
        name,
        "catalog.json" | "live.json" | "enhance.json" | "seasons.json" | "lineup.json"
    ) {
        return true;
    }
    let Some(season) = name
        .strip_prefix("season-")
        .and_then(|s| s.strip_suffix(".json"))
    else {
        return false;
    };
    season.len() == 6
        && season.bytes().all(|b| b.is_ascii_digit())
        && matches!(&season[4..], "01" | "04" | "07" | "10")
}

fn verify(name: &str, hash: Option<&str>, bytes: &[u8]) -> Result<(), String> {
    if name == "catalog.json" && hash.is_none() {
        return Ok(());
    }
    let actual: String = Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if hash == Some(actual.as_str()) {
        Ok(())
    } else {
        Err("Incomplete snapshot".into())
    }
}

// 与账号请求隔离。桌面端从固定仓库读取公开 JSON，不依赖 WebView 的跨域和摘要接口。
async fn download(client: &Client, name: &str, hash: Option<&str>) -> Result<Vec<u8>, String> {
    if !supported(&name) {
        return Err("Unsupported public file".into());
    }
    let mut response = client
        .get(format!("{ROOT}{name}"))
        .timeout(std::time::Duration::from_secs(12))
        .send()
        .await
        .map_err(|_| "Cannot reach public catalog")?;
    if !response.status().is_success() {
        return Err("Public file unavailable".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Cannot read public file")?
    {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err("Public file too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    verify(name, hash, &bytes)?;
    Ok(bytes)
}

type Files = BTreeMap<String, Vec<u8>>;
const MANIFEST: &str = "catalog.json";
const LINEUP: &str = "lineup.json";
const CORE: [&str; 3] = ["live.json", "enhance.json", "seasons.json"];
fn db(storage: &Storage) -> LocalResult<Connection> {
    let db = connect(&storage.file("public.db")?)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS files(name TEXT PRIMARY KEY, data BLOB NOT NULL);",
    )
    .map_err(sqlite)?;
    Ok(db)
}
fn get(db: &Connection, name: &str) -> LocalResult<Option<Vec<u8>>> {
    db.query_row("SELECT data FROM files WHERE name=?1", [name], |r| r.get(0))
        .optional()
        .map_err(sqlite)
}
fn json(bytes: &[u8]) -> LocalResult<Value> {
    serde_json::from_slice(bytes).map_err(|_| "Invalid public JSON".into())
}
fn valid_timestamp(s: &str) -> bool {
    if s.len() != 20 || !s.is_ascii() {
        return false;
    }
    let b = s.as_bytes();
    if [b[4], b[7], b[10], b[13], b[16], b[19]] != *b"--T::Z" {
        return false;
    }
    let n = |i: usize| s[i..i + 2].parse::<u8>().unwrap_or(99);
    s[..4].bytes().all(|x| x.is_ascii_digit())
        && (1..=12).contains(&n(5))
        && (1..=31).contains(&n(8))
        && n(11) < 24
        && n(14) < 60
        && n(17) < 60
}

fn valid_ids(rows: &Value, key: &str) -> bool {
    let mut ids = BTreeSet::new();
    rows.as_array().is_some_and(|rows| {
        !rows.is_empty()
            && rows.iter().all(|row| {
                row[key]
                    .as_u64()
                    .is_some_and(|id| (1..=9_999_999_999).contains(&id) && ids.insert(id))
            })
    })
}

fn manifest(bytes: &[u8]) -> LocalResult<Value> {
    let mut c = json(bytes)?;
    // 2.1 的清单仅允许三个核心文件及季度包。将可选的补录摘要并入本地校验和事务。
    if let Some(hash) = c.get("lineup").cloned() {
        let files = c["files"].as_object_mut().ok_or("Missing public index")?;
        if files.get(LINEUP).is_some_and(|value| value != &hash) {
            return Err("Conflicting lineup hashes".into());
        }
        files.insert(LINEUP.into(), hash);
    }
    let files = c["files"].as_object().ok_or("Missing public index")?;
    let at = c["generated"].as_str().ok_or("Missing timestamp")?;
    if c["version"] != 1
        || !valid_timestamp(at)
        || !c["report"]["conflicts"].is_array()
        || !c["report"]["pending"].is_array()
        || !c["report"]["season"]
            .as_str()
            .is_some_and(|s| supported(&format!("season-{s}.json")))
        || files.len() < 4
        || files.len() > 512
        || CORE.iter().any(|n| !files.contains_key(*n))
        || files.iter().any(|(name, h)| {
            name == MANIFEST
                || !supported(name)
                || !h
                    .as_str()
                    .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        })
    {
        return Err("Invalid public index".into());
    }
    Ok(c)
}

fn validate_file(c: &Value, name: &str, bytes: &[u8]) -> LocalResult<()> {
    verify(name, c["files"][name].as_str(), bytes)?;
    let value = json(bytes)?;
    let valid = match name {
        "live.json" => {
            value["generated_at"] == c["generated"]
                && valid_ids(&value["items"], "bgmId")
                && valid_ids(&value["calendar"], "id")
                && value["subjects"].is_object()
        }
        "enhance.json" => {
            value["entries"].is_object()
                && (value["upcoming"].is_null() || valid_ids(&value["upcoming"]["shows"], "id"))
        }
        LINEUP => value["entries"]
            .as_object()
            .is_some_and(|entries| !entries.is_empty()),
        "seasons.json" => value["seasons"].as_array().is_some_and(|seasons| {
            let mut unique = std::collections::BTreeSet::new();
            seasons.len() + CORE.len() + usize::from(c["files"][LINEUP].is_string())
                == c["files"].as_object().unwrap().len()
                && seasons.iter().all(|s| {
                    s.as_str().is_some_and(|q| {
                        unique.insert(q) && c["files"][format!("season-{q}.json")].is_string()
                    })
                })
        }),
        _ => supported(name) && value["season"] == name[7..13] && valid_ids(&value["shows"], "id"),
    };
    if valid {
        Ok(())
    } else {
        Err(format!("Invalid public file {name}"))
    }
}

fn commit(db: &mut Connection, raw: &[u8], changed: &Files) -> LocalResult<()> {
    let c = manifest(raw)?;
    let tx = db.transaction().map_err(sqlite)?;
    for name in c["files"].as_object().unwrap().keys() {
        if let Some(bytes) = changed.get(name) {
            validate_file(&c, name, bytes)?;
            tx.execute(
                "INSERT OR REPLACE INTO files(name,data) VALUES(?1,?2)",
                params![name, bytes],
            )
            .map_err(sqlite)?;
        } else {
            let bytes = get(&tx, name)?.ok_or("Missing snapshot data")?;
            verify(name, c["files"][name].as_str(), &bytes)?;
        }
    }
    tx.execute(
        "INSERT OR REPLACE INTO files(name,data) VALUES(?1,?2)",
        params![MANIFEST, raw],
    )
    .map_err(sqlite)?;
    tx.execute(
        "DELETE FROM files WHERE name!='catalog.json'
         AND name NOT IN (SELECT key FROM json_each(?1))",
        [c["files"].to_string()],
    )
    .map_err(sqlite)?;
    tx.commit().map_err(sqlite)
}

fn missing(db: &Connection, c: &Value, force: bool) -> LocalResult<Vec<String>> {
    let mut need = Vec::new();
    for (name, h) in c["files"].as_object().unwrap() {
        if force || !get(db, name)?.is_some_and(|b| verify(name, h.as_str(), &b).is_ok()) {
            need.push(name.clone());
        }
    }
    Ok(need)
}

fn bundle(app: &AppHandle, name: &str) -> LocalResult<Vec<u8>> {
    #[cfg(debug_assertions)]
    if let Ok(bytes) = std::fs::read(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../public/data")
            .join(name),
    ) {
        return Ok(bytes);
    }
    app.asset_resolver()
        .get(format!("data/{name}"))
        .map(|asset| asset.bytes)
        .ok_or("Missing embedded file".into())
}
#[derive(serde::Serialize)]
pub struct Snapshot {
    catalog: Value,
    files: BTreeMap<String, Value>,
    changed: usize,
}

fn snapshot(db: &Connection, catalog: Value, changed: usize) -> LocalResult<Snapshot> {
    let mut files = BTreeMap::new();
    for name in CORE
        .into_iter()
        .chain(catalog["files"][LINEUP].is_string().then_some(LINEUP))
    {
        let bytes = get(db, name)?.ok_or("Missing snapshot data")?;
        validate_file(&catalog, name, &bytes)?;
        files.insert(name.to_string(), json(&bytes)?);
    }
    Ok(Snapshot {
        catalog,
        files,
        changed,
    })
}

// 首次启动把安装包中的完整课表写入本机。旧版程序不能覆盖更新的本地数据。
#[tauri::command]
pub async fn load_public(app: AppHandle, storage: State<'_, Storage>) -> LocalResult<Snapshot> {
    let _guard = storage.updates.lock().await;
    let raw = bundle(&app, MANIFEST)?;
    let embedded = manifest(&raw)?;
    let mut db = db(&storage)?;
    if let Some(disk) = get(&db, MANIFEST)?.and_then(|raw| manifest(&raw).ok()) {
        if disk["generated"].as_str() > embedded["generated"].as_str()
            || (disk["generated"] == embedded["generated"]
                && (disk["lineup"].is_string() || !embedded["lineup"].is_string()))
        {
            if let Ok(local) = snapshot(&db, disk, 0) {
                return Ok(local);
            }
        }
    }
    let mut files = Files::new();
    for name in missing(&db, &embedded, false)? {
        files.insert(name.clone(), bundle(&app, &name)?);
    }
    commit(&mut db, &raw, &files)?;
    snapshot(&db, embedded, 0)
}

// 所有网络请求完成后才开始写事务。下载、校验或写盘中断时，原课表仍可读取。
#[tauri::command]
pub async fn update_public(
    client: State<'_, Client>,
    storage: State<'_, Storage>,
    force: bool,
) -> LocalResult<Snapshot> {
    let _guard = storage.updates.lock().await;
    let raw = download(&client, MANIFEST, None).await?;
    let next = manifest(&raw)?;
    let mut db = db(&storage)?;
    let previous = get(&db, MANIFEST)?.and_then(|raw| manifest(&raw).ok());
    if let Some(ref prior) = previous {
        if prior["generated"] == next["generated"]
            && prior["lineup"].is_string()
            && !next["lineup"].is_string()
        {
            return snapshot(&db, prior.clone(), 0);
        }
        if prior["generated"].as_str() > next["generated"].as_str() {
            return Err("Older public index".into());
        }
    }
    let mut changed = Files::new();
    for name in missing(&db, &next, force)? {
        let bytes = download(&client, &name, next["files"][&name].as_str()).await?;
        changed.insert(name, bytes);
    }
    if !changed.is_empty() || previous.as_ref() != Some(&next) {
        commit(&mut db, &raw, &changed)?;
    }
    snapshot(&db, next, changed.len())
}

#[tauri::command]
pub fn read_archive(storage: State<'_, Storage>, name: String, hash: String) -> LocalResult<Value> {
    if !supported(&name) || !name.starts_with("season-") {
        return Err("Invalid season".into());
    }
    let bytes = get(&db(&storage)?, &name)?.ok_or("Missing archive")?;
    verify(&name, Some(&hash), &bytes)?;
    json(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_snapshot() {
        assert!(valid_timestamp("2026-12-31T22:20:00Z"));
        assert!(!valid_timestamp("2026-13-31T22:20:00Z"));
        assert!(!valid_timestamp("zzzz-xx-00T23:00:00Z"));
        assert!(valid_ids(&serde_json::json!([{"id":2}]), "id"));
        assert!(!valid_ids(&serde_json::json!([{"id":0}]), "id"));
        assert!(!valid_ids(&serde_json::json!([{"id":1},{"id":1}]), "id"));
        assert!(supported("season-202701.json"));
        assert!(!supported("season-202702.json"));
        assert!(!supported("season-202701.json?archive"));
        assert!(!supported("../data/season-202701.json"));
        assert!(verify("catalog.json", None, b"{}").is_ok());
        assert!(verify("live.json", None, b"{}").is_err());
        let hash = "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";
        assert!(verify("live.json", Some(hash), b"{}").is_ok());
        assert!(verify("live.json", Some(hash), b"[]").is_err());
    }

    #[test]
    fn bundled_snapshot_incremental_and_rollback() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::new(dir.path().to_owned());
        let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../public/data");
        let raw = std::fs::read(folder.join(MANIFEST)).unwrap();
        let c = manifest(&raw).unwrap();
        assert_eq!(c["files"][LINEUP], c["lineup"]);
        assert!(c["lineup"].is_string());
        let mut conn = db(&storage).unwrap();
        let mut files = Files::new();
        for name in missing(&conn, &c, false).unwrap() {
            files.insert(name.clone(), std::fs::read(folder.join(name)).unwrap());
        }
        assert!(files.len() >= 54);
        commit(&mut conn, &raw, &files).unwrap();
        drop(conn);
        let mut conn = db(&storage).unwrap();
        assert_eq!(missing(&conn, &c, false).unwrap().len(), 0);
        assert_eq!(missing(&conn, &c, true).unwrap().len(), files.len());
        let mut next = c.clone();
        let mut changed = Files::new();
        for name in ["enhance.json", "season-201401.json"] {
            let mut bytes = files[name].clone();
            bytes.push(b' ');
            next["files"][name] = Value::String(
                Sha256::digest(&bytes)
                    .iter()
                    .map(|b| format!("{b:02x}"))
                    .collect(),
            );
            changed.insert(name.to_string(), bytes);
        }
        assert_eq!(
            missing(&conn, &next, false).unwrap(),
            vec!["enhance.json", "season-201401.json"]
        );
        let raw2 = serde_json::to_vec(&next).unwrap();
        let mut invalid = changed.clone();
        invalid.insert("season-201401.json".into(), b"{}".to_vec());
        assert!(commit(&mut conn, &raw2, &invalid).is_err());
        assert_eq!(missing(&conn, &c, false).unwrap().len(), 0);
        assert_eq!(get(&conn, MANIFEST).unwrap(), Some(raw));
        commit(&mut conn, &raw2, &changed).unwrap();
        drop(conn);
        assert!(missing(&db(&storage).unwrap(), &next, false)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn upgrade_legacy_snapshot_and_reject_incomplete_lineup() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::new(dir.path().to_owned());
        let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../public/data");
        let raw = std::fs::read(folder.join(MANIFEST)).unwrap();
        let full = manifest(&raw).unwrap();
        let mut legacy = json(&raw).unwrap();
        assert!(legacy["files"].get(LINEUP).is_none());
        legacy.as_object_mut().unwrap().remove("lineup");
        let old = serde_json::to_vec(&legacy).unwrap();
        let mut conn = db(&storage).unwrap();
        let mut files = Files::new();
        for name in missing(&conn, &legacy, false).unwrap() {
            files.insert(name.clone(), std::fs::read(folder.join(name)).unwrap());
        }
        commit(&mut conn, &old, &files).unwrap();
        assert!(!snapshot(&conn, legacy.clone(), 0)
            .unwrap()
            .files
            .contains_key(LINEUP));
        assert_eq!(missing(&conn, &full, false).unwrap(), [LINEUP]);
        let mut patch = Files::new();
        patch.insert(LINEUP.into(), b"{}".to_vec());
        assert!(commit(&mut conn, &raw, &patch).is_err());
        assert_eq!(
            get(&conn, MANIFEST).unwrap().as_deref(),
            Some(old.as_slice())
        );
        assert!(get(&conn, LINEUP).unwrap().is_none());
        patch.insert(LINEUP.into(), std::fs::read(folder.join(LINEUP)).unwrap());
        commit(&mut conn, &raw, &patch).unwrap();
        drop(conn);
        let conn = db(&storage).unwrap();
        let view = snapshot(&conn, full.clone(), 1).unwrap();
        assert!(view.files[LINEUP]["entries"].is_object());
        assert!(missing(&conn, &full, false).unwrap().is_empty());
        let mut mismatch = full;
        mismatch["lineup"] = Value::String("0".repeat(64));
        assert!(manifest(&serde_json::to_vec(&mismatch).unwrap()).is_err());
    }
}
