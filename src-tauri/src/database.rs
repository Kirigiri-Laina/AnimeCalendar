//! 个人记录按 Bangumi 数值 ID 隔离。一次用户操作对应一次 SQLite 事务。
use crate::vault::Vault;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::State;
#[cfg(desktop)]
use tauri_plugin_opener::OpenerExt;

pub type Result<T> = std::result::Result<T, String>;
const DB_VERSION: i64 = 3;
const LOCAL_PROFILE_ID: &str = "local:default";
const TABLES: [&str; 9] = [
    "collections",
    "episodes",
    "timeline",
    "sync_base",
    "outbox",
    "conflicts",
    "sync_meta",
    "remote_pull",
    "library",
];
const UNAVAILABLE: &str = "Local database unavailable";
type Parts = BTreeMap<String, String>;

pub struct Storage {
    pub root: PathBuf,
    session: Mutex<()>,
    pub updates: tokio::sync::Mutex<()>,
    pub covers: tokio::sync::Semaphore,
    pub cache: Mutex<crate::covers::Policy>,
}

pub fn sqlite(error: rusqlite::Error) -> String {
    // 数据库错误中可能带查询值，界面仅显示错误类型。
    error
        .sqlite_error_code()
        .map(|c| format!("SQLite {c:?}"))
        .unwrap_or_else(|| UNAVAILABLE.into())
}

pub fn connect(path: &Path) -> Result<Connection> {
    let db = Connection::open(path).map_err(sqlite)?;
    db.busy_timeout(std::time::Duration::from_secs(4))
        .map_err(sqlite)?;
    db.execute_batch("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;")
        .map_err(sqlite)?;
    Ok(db)
}

fn migrate(db: &mut Connection) -> Result<()> {
    let version: i64 = db
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(sqlite)?;
    if version > DB_VERSION {
        return Err("This database needs a newer version of the app".into());
    }
    if version == DB_VERSION {
        return Ok(());
    }
    let tx = db.transaction().map_err(sqlite)?;
    if version < 1 {
        tx.execute_batch("
          CREATE TABLE profiles(id TEXT PRIMARY KEY, username TEXT NOT NULL, nickname TEXT NOT NULL, avatar TEXT, remember INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'bangumi');
          CREATE TABLE device(id INTEGER PRIMARY KEY CHECK(id=1), active TEXT REFERENCES profiles(id) ON DELETE SET NULL, prefs TEXT NOT NULL DEFAULT '{}');
          INSERT INTO device(id) VALUES(1);").map_err(sqlite)?;
    }
    let has_kind: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('profiles') WHERE name='kind')",
            [],
            |r| r.get(0),
        )
        .map_err(sqlite)?;
    if (1..3).contains(&version) && !has_kind {
        tx.execute_batch("ALTER TABLE profiles ADD COLUMN kind TEXT NOT NULL DEFAULT 'bangumi';")
            .map_err(sqlite)?;
    }
    // 各模块独立写入，修改评分不重写历史时间线和统计资料。
    for table in TABLES {
        tx.execute_batch(&format!("CREATE TABLE IF NOT EXISTS {table}(
          owner TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE, payload TEXT NOT NULL CHECK(json_valid(payload)));")).map_err(sqlite)?;
    }
    tx.pragma_update(None, "user_version", DB_VERSION)
        .map_err(sqlite)?;
    tx.commit().map_err(sqlite)
}

impl Storage {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            session: Mutex::new(()),
            updates: tokio::sync::Mutex::new(()),
            covers: tokio::sync::Semaphore::new(5),
            cache: Mutex::new(Default::default()),
        }
    }

    pub fn file(&self, name: &str) -> Result<PathBuf> {
        fs::create_dir_all(&self.root).map_err(|_| UNAVAILABLE.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&self.root, fs::Permissions::from_mode(0o700))
                .map_err(|_| UNAVAILABLE)?;
        }
        Ok(self.root.join(name))
    }
    fn db(&self) -> Result<Connection> {
        let mut db = connect(&self.file("bangumi.db")?)?;
        migrate(&mut db)?;
        Ok(db)
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    id: String,
    username: String,
    nickname: String,
    avatar: Option<String>,
    remember: bool,
    #[serde(default = "bangumi_kind")]
    kind: String,
}

fn bangumi_kind() -> String {
    "bangumi".into()
}

#[derive(Serialize)]
pub struct ProfileData {
    profile: Profile,
    parts: Parts,
}
#[derive(Serialize)]
pub struct Local {
    prefs: String,
    profile: Option<Profile>,
    parts: Parts,
    token: Option<String>,
    locked: bool,
}

fn active(db: &Connection) -> Result<Option<String>> {
    db.query_row("SELECT active FROM device WHERE id=1", [], |r| r.get(0))
        .map_err(sqlite)
}

fn snapshot(db: &Connection) -> Result<Local> {
    let prefs: String = db
        .query_row("SELECT prefs FROM device WHERE id=1", [], |r| r.get(0))
        .map_err(sqlite)?;
    let profile=db.query_row("SELECT p.id,username,nickname,avatar,remember,kind FROM profiles p JOIN device d ON p.id=d.active",[],|r|
        Ok(Profile{id:r.get(0)?,username:r.get(1)?,nickname:r.get(2)?,avatar:r.get(3)?,remember:r.get(4)?,kind:r.get(5)?})).optional().map_err(sqlite)?;
    let mut parts = Parts::new();
    if let Some(ref p) = profile {
        for table in TABLES {
            if let Some(text) = db
                .query_row(
                    &format!("SELECT payload FROM {table} WHERE owner=?1"),
                    [&p.id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(sqlite)?
            {
                parts.insert(table.to_string(), text);
            }
        }
    }
    Ok(Local {
        prefs,
        profile,
        parts,
        token: None,
        locked: false,
    })
}

#[tauri::command(async)]
pub fn load_local(storage: State<'_, Storage>, vault: State<'_, Vault>) -> Result<Local> {
    let _lock = storage.session.lock().map_err(|_| UNAVAILABLE)?;
    let mut db = storage.db()?;
    let mut local = snapshot(&db)?;
    // 本机账号只有勾选「记住登录」后才跨进程保留当前身份。
    if let Some(p) = local
        .profile
        .as_ref()
        .filter(|p| p.kind == "local" && !p.remember)
    {
        detach(&mut db, &p.id, false)?;
        local = snapshot(&db)?;
    }
    if let Some(ref p) = local.profile {
        if p.kind == "bangumi" && p.remember {
            local.token = vault.read(&p.id).unwrap_or_default();
            local.locked = local.token.is_none();
        }
    }
    Ok(local)
}

fn has_secret(v: &Value) -> bool {
    match v {
        Value::Object(o) => o.iter().any(|(k, v)| {
            matches!(
                k.to_ascii_lowercase().as_str(),
                "token"
                    | "access_token"
                    | "accesstoken"
                    | "refresh_token"
                    | "refreshtoken"
                    | "authorization"
                    | "password"
            ) || has_secret(v)
        }),
        Value::Array(a) => a.iter().any(has_secret),
        _ => false,
    }
}

fn validate(text: &str) -> Result<()> {
    let value: Value = serde_json::from_str(text).map_err(|_| "Invalid local data")?;
    if has_secret(&value) {
        return Err("Credentials cannot be saved here".into());
    }
    Ok(())
}

fn save(
    db: &mut Connection,
    owner: Option<String>,
    prefs: Option<String>,
    parts: Parts,
) -> Result<()> {
    let tx = db.transaction().map_err(sqlite)?;
    if active(&tx)? != owner {
        return Err("Account changed".into());
    }
    if let Some(text) = prefs {
        validate(&text)?;
        tx.execute("UPDATE device SET prefs=?1 WHERE id=1", [text])
            .map_err(sqlite)?;
    }
    for (table, text) in parts {
        if !TABLES.contains(&table.as_str()) || owner.is_none() {
            return Err("Invalid data section".into());
        }
        validate(&text)?;
        tx.execute(&format!("INSERT INTO {table}(owner,payload) VALUES (?1,?2) ON CONFLICT(owner) DO UPDATE SET payload=excluded.payload"),params![owner,text]).map_err(sqlite)?;
    }
    tx.commit().map_err(sqlite)
}

#[tauri::command]
pub async fn save_local(
    storage: State<'_, Storage>,
    owner: Option<String>,
    prefs: Option<String>,
    parts: Parts,
) -> Result<()> {
    let _lock = storage.session.lock().map_err(|_| UNAVAILABLE)?;
    save(&mut storage.db()?, owner, prefs, parts)
}

fn select(db: &mut Connection, p: &Profile) -> Result<Local> {
    let tx = db.transaction().map_err(sqlite)?;
    tx.execute("INSERT INTO profiles(id,username,nickname,avatar,remember,kind) VALUES(?1,?2,?3,?4,?5,?6)
        ON CONFLICT(id) DO UPDATE SET username=excluded.username,nickname=excluded.nickname,avatar=excluded.avatar,remember=excluded.remember,kind=excluded.kind",
        params![p.id,p.username,p.nickname,p.avatar,p.remember,p.kind]).map_err(sqlite)?;
    tx.execute("UPDATE device SET active=?1 WHERE id=1", [&p.id])
        .map_err(sqlite)?;
    let local = snapshot(&tx)?;
    tx.commit().map_err(sqlite)?;
    Ok(local)
}

#[tauri::command(async)]
pub fn select_profile(
    storage: State<'_, Storage>,
    vault: State<'_, Vault>,
    profile: Profile,
    token: Option<String>,
) -> Result<Local> {
    let _lock = storage.session.lock().map_err(|_| UNAVAILABLE)?;
    if profile.kind != "bangumi"
        || profile.id.parse::<u64>().unwrap_or(0) == 0
        || profile.username.is_empty()
        || profile.username.len() > 64
        || !profile
            .username
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err("Invalid account".into());
    }
    let mut db = storage.db()?;
    if profile.remember {
        let t = token
            .filter(|t| !t.is_empty() && t.len() <= 2048)
            .ok_or("Missing token")?;
        vault.write(&profile.id, &t)?;
    } else if remembered(&db, &profile.id)? {
        vault.remove(&profile.id)?;
    }
    let result = select(&mut db, &profile);
    if result.is_err() && profile.remember {
        let _ = vault.remove(&profile.id);
    }
    result
}

fn select_local(db: &mut Connection, remember: bool) -> Result<Local> {
    let tx = db.transaction().map_err(sqlite)?;
    tx.execute("INSERT INTO profiles(id,username,nickname,avatar,remember,kind) VALUES(?1,?1,'本机账号',NULL,?2,'local')
        ON CONFLICT(id) DO UPDATE SET remember=excluded.remember,kind='local'",
        params![LOCAL_PROFILE_ID, remember]).map_err(sqlite)?;
    tx.execute("UPDATE device SET active=?1 WHERE id=1", [LOCAL_PROFILE_ID])
        .map_err(sqlite)?;
    let local = snapshot(&tx)?;
    tx.commit().map_err(sqlite)?;
    Ok(local)
}

#[tauri::command(async)]
pub fn select_local_profile(storage: State<'_, Storage>, remember: bool) -> Result<Local> {
    let _lock = storage.session.lock().map_err(|_| UNAVAILABLE)?;
    select_local(&mut storage.db()?, remember)
}

#[tauri::command(async)]
pub fn local_profile_data(storage: State<'_, Storage>) -> Result<Option<ProfileData>> {
    let _lock = storage.session.lock().map_err(|_| UNAVAILABLE)?;
    let db = storage.db()?;
    let profile = db
        .query_row(
            "SELECT id,username,nickname,avatar,remember,kind FROM profiles WHERE id=?1",
            [LOCAL_PROFILE_ID],
            |r| {
                Ok(Profile {
                    id: r.get(0)?,
                    username: r.get(1)?,
                    nickname: r.get(2)?,
                    avatar: r.get(3)?,
                    remember: r.get(4)?,
                    kind: r.get(5)?,
                })
            },
        )
        .optional()
        .map_err(sqlite)?;
    let Some(profile) = profile else {
        return Ok(None);
    };
    let mut parts = Parts::new();
    for table in TABLES {
        if let Some(text) = db
            .query_row(
                &format!("SELECT payload FROM {table} WHERE owner=?1"),
                [LOCAL_PROFILE_ID],
                |r| r.get(0),
            )
            .optional()
            .map_err(sqlite)?
        {
            parts.insert(table.to_string(), text);
        }
    }
    Ok(Some(ProfileData { profile, parts }))
}

#[tauri::command(async)]
pub fn set_local_avatar(storage: State<'_, Storage>, avatar: Option<String>) -> Result<()> {
    let _lock = storage.session.lock().map_err(|_| UNAVAILABLE)?;
    if let Some(ref image) = avatar {
        if image.len() > 1_400_000
            || !(image.starts_with("data:image/png;base64,")
                || image.starts_with("data:image/jpeg;base64,")
                || image.starts_with("data:image/webp;base64,"))
        {
            return Err("Invalid avatar".into());
        }
    }
    let db = storage.db()?;
    if active(&db)?.as_deref() != Some(LOCAL_PROFILE_ID) {
        return Err("Account changed".into());
    }
    db.execute(
        "UPDATE profiles SET avatar=?1 WHERE id=?2 AND kind='local'",
        params![avatar, LOCAL_PROFILE_ID],
    )
    .map_err(sqlite)?;
    Ok(())
}

fn remembered(db: &Connection, id: &str) -> Result<bool> {
    Ok(db
        .query_row("SELECT remember FROM profiles WHERE id=?1", [id], |r| {
            r.get(0)
        })
        .optional()
        .map_err(sqlite)?
        .unwrap_or(false))
}

fn detach(db: &mut Connection, id: &str, erase: bool) -> Result<()> {
    let tx = db.transaction().map_err(sqlite)?;
    if active(&tx)?.as_deref() != Some(id) {
        return Err("Account changed".into());
    }
    tx.execute("UPDATE device SET active=NULL WHERE id=1", [])
        .map_err(sqlite)?;
    if erase {
        tx.execute("DELETE FROM profiles WHERE id=?1", [id])
            .map_err(sqlite)?;
    } else {
        tx.execute("UPDATE profiles SET remember=0 WHERE id=?1", [id])
            .map_err(sqlite)?;
    }
    tx.commit().map_err(sqlite)?;
    if erase {
        let _ = db.execute_batch("VACUUM;");
    }
    Ok(())
}

#[tauri::command(async)]
pub fn leave_profile(
    storage: State<'_, Storage>,
    vault: State<'_, Vault>,
    owner: String,
    erase: bool,
) -> Result<()> {
    let _lock = storage.session.lock().map_err(|_| UNAVAILABLE)?;
    let mut db = storage.db()?;
    if active(&db)?.as_ref() != Some(&owner) {
        return Err("Account changed".into());
    }
    let kind = db
        .query_row("SELECT kind FROM profiles WHERE id=?1", [&owner], |r| {
            r.get::<_, String>(0)
        })
        .optional()
        .map_err(sqlite)?;
    if kind.as_deref() == Some("bangumi") && remembered(&db, &owner)? {
        vault.remove(&owner)?;
    }
    detach(&mut db, &owner, erase)
}

#[derive(Serialize)]
pub struct Usage {
    personal: u64,
    public: u64,
    images: u64,
    count: u64,
    directory: String,
}

#[tauri::command(async)]
pub fn disk_usage(storage: State<'_, Storage>) -> Result<Usage> {
    let size = |name: &str| {
        fs::metadata(storage.root.join(name))
            .map(|m| m.len())
            .unwrap_or(0)
    };
    let (images, count) = crate::covers::usage(&storage)?;
    Ok(Usage {
        personal: size("bangumi.db"),
        public: size("public.db"),
        images,
        count,
        directory: storage.root.to_string_lossy().to_string(),
    })
}

#[cfg(desktop)]
#[tauri::command]
pub fn show_directory(app: tauri::AppHandle, storage: State<'_, Storage>) -> Result<()> {
    app.opener()
        .open_path(storage.root.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|_| UNAVAILABLE.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn profile(id: &str) -> Profile {
        Profile {
            id: id.into(),
            username: format!("member{id}"),
            nickname: "Name".into(),
            avatar: None,
            remember: false,
            kind: "bangumi".into(),
        }
    }
    fn changes() -> Parts {
        Parts::from([
            (
                "collections".into(),
                r#"{"status":{"1":"watching"}}"#.into(),
            ),
            ("outbox".into(), r#"{"items":{"1":{"ep":4}}}"#.into()),
        ])
    }

    #[test]
    fn persist_restart_accounts_and_delete() {
        let dir = tempfile::tempdir().unwrap();
        let store = Storage::new(dir.path().to_owned());
        let mut db = store.db().unwrap();
        select(&mut db, &profile("1")).unwrap();
        save(
            &mut db,
            Some("1".into()),
            Some(r#"{"lang":"en"}"#.into()),
            changes(),
        )
        .unwrap();
        drop(db);
        let mut db = store.db().unwrap();
        let first = snapshot(&db).unwrap();
        assert_eq!(first.parts, changes());
        assert!(first.token.is_none());
        detach(&mut db, "1", false).unwrap();
        assert!(snapshot(&db).unwrap().parts.is_empty());
        assert!(select(&mut db, &profile("2")).unwrap().parts.is_empty());
        assert!(save(&mut db, Some("1".into()), None, changes()).is_err());
        assert!(detach(&mut db, "1", true).is_err());
        assert_eq!(select(&mut db, &profile("1")).unwrap().parts, changes());
        detach(&mut db, "1", true).unwrap();
        let empty = select(&mut db, &profile("1")).unwrap();
        assert!(empty.parts.is_empty());
        assert_eq!(first.prefs, empty.prefs);
    }

    #[test]
    fn failed_batch_is_atomic_and_credentials_stay_out() {
        assert!(validate(r#"{"p":{"Authorization":"forbidden"}}"#).is_err());
        assert!(validate(r#"{"tags":["access_token","password"]}"#).is_ok());
        let mut db = Connection::open_in_memory().unwrap();
        db.pragma_update(None, "foreign_keys", true).unwrap();
        migrate(&mut db).unwrap();
        select(&mut db, &profile("22")).unwrap();
        let mut parts = changes();
        parts.insert("timeline".into(), r#"[{"token":"test"}]"#.into());
        assert!(save(&mut db, Some("22".into()), Some("{}".into()), parts).is_err());
        assert!(snapshot(&db).unwrap().parts.is_empty());
        db.pragma_update(None, "user_version", DB_VERSION + 1)
            .unwrap();
        assert!(migrate(&mut db).is_err());
    }

    #[test]
    fn migration_preserves_previous_records() {
        let mut db = Connection::open_in_memory().unwrap();
        migrate(&mut db).unwrap();
        select(&mut db, &profile("9")).unwrap();
        save(&mut db, Some("9".into()), None, changes()).unwrap();
        db.execute_batch("DROP TABLE conflicts; PRAGMA user_version=1;")
            .unwrap();
        migrate(&mut db).unwrap();
        assert_eq!(snapshot(&db).unwrap().parts, changes());
    }

    #[test]
    fn local_profile_is_separate_and_can_be_reselected() {
        let mut db = Connection::open_in_memory().unwrap();
        migrate(&mut db).unwrap();
        select(&mut db, &profile("9")).unwrap();
        save(&mut db, Some("9".into()), None, changes()).unwrap();
        let local = select_local(&mut db, true).unwrap();
        assert_eq!(local.profile.unwrap().kind, "local");
        assert!(local.parts.is_empty());
        save(&mut db, Some(LOCAL_PROFILE_ID.into()), None, changes()).unwrap();
        let bgm = select(&mut db, &profile("9")).unwrap();
        assert_eq!(bgm.parts, changes());
        let local = select_local(&mut db, false).unwrap();
        assert_eq!(local.parts, changes());
    }

    #[test]
    fn v2_migration_adds_kind_without_changing_existing_profiles() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE profiles(id TEXT PRIMARY KEY, username TEXT NOT NULL, nickname TEXT NOT NULL, avatar TEXT, remember INTEGER NOT NULL DEFAULT 0); CREATE TABLE device(id INTEGER PRIMARY KEY CHECK(id=1), active TEXT REFERENCES profiles(id) ON DELETE SET NULL, prefs TEXT NOT NULL DEFAULT '{}'); CREATE TABLE outbox(owner TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE, payload TEXT NOT NULL CHECK(json_valid(payload))); INSERT INTO device(id) VALUES(1); INSERT INTO profiles(id,username,nickname,remember) VALUES('42','user42','Existing',1); INSERT INTO outbox(owner,payload) VALUES('42','{\"items\":{\"7\":{\"rate\":9}}}'); UPDATE device SET active='42'; PRAGMA user_version=2;").unwrap();
        migrate(&mut db).unwrap();
        let p = db
            .query_row(
                "SELECT kind,remember FROM profiles WHERE id='42'",
                [],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)),
            )
            .unwrap();
        assert_eq!(p, ("bangumi".into(), true));
        assert_eq!(active(&db).unwrap().as_deref(), Some("42"));
        let queue: String = db
            .query_row("SELECT payload FROM outbox WHERE owner='42'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(queue, r#"{"items":{"7":{"rate":9}}}"#);
    }
}
