//! 新进程先报告版本，再等待旧进程释放锁。确认失败时，旧进程保留窗口并恢复原文件。
use super::{Result, CURRENT, INSTALL, INVALID, STORAGE};
use std::{
    env,
    fs::{self, File},
    path::{Path, PathBuf},
    process::{Child, Command},
    thread::sleep,
    time::{Duration, Instant},
};

const RESUME: &str = "ANIME_CALENDAR_UPDATE_DIR";
const PREFIX: &str = ".anime-calendar-update-";
#[cfg(windows)]
const PREVIOUS: &str = "previous.exe";
#[cfg(target_os = "macos")]
const PREVIOUS: &str = "previous.app";

fn location() -> Result<PathBuf> {
    let exe = env::current_exe().map_err(|_| INSTALL)?;
    #[cfg(windows)]
    return Ok(exe);
    #[cfg(target_os = "macos")]
    {
        let bundle = exe.ancestors().nth(3).ok_or(INSTALL)?;
        if bundle.extension().is_none_or(|e| e != "app")
            || exe != bundle.join("Contents/MacOS/anime-calendar")
        {
            return Err(INSTALL);
        }
        Ok(bundle.to_path_buf())
    }
}

fn launch_path(current: &Path) -> PathBuf {
    #[cfg(windows)]
    return current.to_path_buf();
    #[cfg(target_os = "macos")]
    return current.join("Contents/MacOS/anime-calendar");
}

#[cfg(windows)]
fn prepare(file: &Path, work: &Path, _version: &str) -> Result<PathBuf> {
    use std::io::{self, Read, Write};
    let mut archive =
        zip::ZipArchive::new(File::open(file).map_err(|_| INVALID)?).map_err(|_| INVALID)?;
    let mut entry = archive.by_name("AnimeCalendar.exe").map_err(|_| INVALID)?;
    let size = entry.size();
    if !entry.is_file() || !(2..=super::MAX_PACKAGE).contains(&size) {
        return Err(INVALID);
    }
    let staged = work.join("next.exe");
    let mut output = File::create_new(&staged).map_err(|_| STORAGE)?;
    let mut magic = [0; 2];
    entry.read_exact(&mut magic).map_err(|_| INVALID)?;
    if magic != *b"MZ" {
        return Err(INVALID);
    }
    output.write_all(&magic).map_err(|_| STORAGE)?;
    if io::copy(&mut entry.take(size - 1), &mut output).map_err(|_| STORAGE)? != size - 2 {
        return Err(INVALID);
    }
    output.sync_all().map_err(|_| STORAGE)?;
    Ok(staged)
}

#[cfg(target_os = "macos")]
fn prepare(file: &Path, work: &Path, version: &str) -> Result<PathBuf> {
    fn run(command: &mut Command) -> Result<Vec<u8>> {
        let output = command.output().map_err(|_| INSTALL)?;
        if !output.status.success() {
            return Err(INSTALL);
        }
        Ok(output.stdout)
    }
    let mount = work.join("volume");
    fs::create_dir(&mount).map_err(|_| STORAGE)?;
    run(Command::new("/usr/bin/hdiutil")
        .args([
            "attach",
            "-readonly",
            "-nobrowse",
            "-noautoopen",
            "-mountpoint",
        ])
        .arg(&mount)
        .arg(file))?;
    let staged = work.join("next.app");
    let copied = run(Command::new("/usr/bin/ditto")
        .arg(mount.join("Anime Calendar.app"))
        .arg(&staged));
    run(Command::new("/usr/bin/hdiutil").arg("detach").arg(&mount))?;
    copied?;
    run(Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(&staged))?;
    let info = staged.join("Contents/Info.plist");
    for (key, expected) in [
        (
            "CFBundleIdentifier",
            "io.github.kirigiri-laina.bangumi-timetable",
        ),
        ("CFBundleShortVersionString", version),
    ] {
        let output = run(Command::new("/usr/bin/plutil")
            .args(["-extract", key, "raw", "-o", "-"])
            .arg(&info))?;
        if String::from_utf8_lossy(&output).trim() != expected {
            return Err(INVALID);
        }
    }
    if !launch_path(&staged).is_file() {
        return Err(INVALID);
    }
    Ok(staged)
}

fn start(mut child: Child, work: &Path, version: &str) -> Result<()> {
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        if !matches!(child.try_wait(), Ok(None)) {
            break;
        }
        if work.join("started").is_file() {
            if fs::read_to_string(work.join("started")).is_ok_and(|s| s == version) {
                return Ok(());
            }
            break;
        }
        sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
    Err(INSTALL)
}

fn replace(
    work: tempfile::TempDir,
    current: &Path,
    staged: &Path,
    launch: impl FnOnce(&Path, &Path) -> Result<()>,
) -> Result<File> {
    let lock = File::create_new(work.path().join("handoff")).map_err(|_| STORAGE)?;
    lock.lock().map_err(|_| STORAGE)?;
    let backup = work.path().join(PREVIOUS);
    fs::rename(current, &backup).map_err(|_| INSTALL)?;
    // 从此处起，任何清理操作都必须确保旧文件已经还原，或新版已接手。
    let work = work.keep();
    if fs::rename(staged, current).is_ok() {
        if launch(current, &work).is_ok() {
            return Ok(lock);
        }
        fs::rename(current, staged).map_err(|_| "restore")?;
    }
    fs::rename(&backup, current).map_err(|_| "restore")?;
    drop(lock);
    let _ = fs::remove_dir_all(&work);
    Err(INSTALL)
}

pub(super) fn install(file: &Path, version: &str) -> Result<File> {
    let current = location()?;
    let work = tempfile::Builder::new()
        .prefix(PREFIX)
        .rand_bytes(16)
        .tempdir_in(current.parent().ok_or(INSTALL)?)
        .map_err(|_| STORAGE)?;
    let staged = prepare(file, work.path(), version)?;
    replace(work, &current, &staged, |path, dir| {
        let child = Command::new(launch_path(path))
            .current_dir(path.parent().ok_or(INSTALL)?)
            .env(RESUME, dir.file_name().ok_or(INSTALL)?)
            .spawn()
            .map_err(|_| INSTALL)?;
        start(child, dir, version)
    })
}

// 放在单实例插件和数据库初始化之前。环境变量只能选中程序旁的临时目录。
pub(crate) fn resume() -> bool {
    let Ok(name) = env::var(RESUME) else {
        return true;
    };
    env::remove_var(RESUME);
    let Some(suffix) = name.strip_prefix(PREFIX) else {
        return true;
    };
    if suffix.len() != 16 || !suffix.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return true;
    }
    let Ok(current) = location() else {
        return false;
    };
    let Some(parent) = current.parent() else {
        return false;
    };
    let dir = parent.join(name);
    if dir.is_symlink() || !dir.is_dir() {
        return false;
    }
    let Ok(guard) = File::options()
        .read(true)
        .write(true)
        .open(dir.join("handoff"))
    else {
        return false;
    };
    if !matches!(guard.try_lock(), Err(std::fs::TryLockError::WouldBlock)) {
        return false;
    }
    let signal = dir.join("version");
    if fs::write(&signal, CURRENT).is_err()
        || fs::rename(signal, dir.join("started")).is_err()
        || guard.lock().is_err()
    {
        return false;
    }
    drop(guard);
    let backup = dir.join(PREVIOUS);
    for _ in 0..30 {
        #[cfg(windows)]
        let result = fs::remove_file(&backup);
        #[cfg(target_os = "macos")]
        let result = fs::remove_dir_all(&backup);
        if result.is_ok() || !backup.exists() {
            break;
        }
        sleep(Duration::from_millis(100));
    }
    for name in ["started", "handoff"] {
        let _ = fs::remove_file(dir.join(name));
    }
    let _ = fs::remove_dir(dir.join("volume"));
    let _ = fs::remove_dir(dir);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abort_restores_previous_program_and_keeps_neighboring_files() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("old");
        let prefs = root.path().join("personal");
        fs::write(&current, b"original").unwrap();
        fs::write(&prefs, b"unchanged").unwrap();
        for stage in [false, true] {
            let work = tempfile::tempdir_in(root.path()).unwrap();
            let path = work.path().join("next");
            if stage {
                fs::write(&path, b"new").unwrap();
            }
            assert_eq!(
                replace(work, &current, &path, |new, _| {
                    assert!(stage);
                    assert_eq!(fs::read(new).unwrap(), b"new");
                    Err(INSTALL)
                })
                .unwrap_err(),
                INSTALL
            );
            assert_eq!(fs::read(&current).unwrap(), b"original");
            assert_eq!(fs::read(&prefs).unwrap(), b"unchanged");
            assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
        }
    }

    #[test]
    fn extract_actual_release_when_supplied() {
        let Some(path) = env::var_os("CALENDAR_VERIFY_PACKAGE") else {
            return;
        };
        let dest = tempfile::tempdir().unwrap();
        let staged = prepare(Path::new(&path), dest.path(), CURRENT).unwrap();
        assert!(launch_path(&staged).metadata().unwrap().len() > 100_000);
    }

    fn copy_test_program(target: &Path) {
        let binary = launch_path(target);
        fs::create_dir_all(binary.parent().unwrap()).unwrap();
        fs::copy(env::current_exe().unwrap(), binary).unwrap();
    }

    #[test]
    fn running_portable_handoff() {
        // 用测试进程的副本实际替换运行中的可执行文件，避免接触已安装的应用。
        const MODE: &str = "ANIME_CALENDAR_TEST_STEP";
        const TEST: &str = "update::desktop::tests::running_portable_handoff";
        match env::var(MODE).as_deref() {
            Ok("old") => {
                let current = location().unwrap();
                let work = tempfile::Builder::new()
                    .prefix(PREFIX)
                    .rand_bytes(16)
                    .tempdir_in(current.parent().unwrap())
                    .unwrap();
                let staged = work.path().join(current.file_name().unwrap());
                copy_test_program(&staged);
                let guard = replace(work, &current, &staged, |program, dir| {
                    let child = Command::new(launch_path(program))
                        .args(["--exact", TEST])
                        .env(MODE, "new")
                        .env(RESUME, dir.file_name().unwrap())
                        .spawn()
                        .unwrap();
                    start(child, dir, CURRENT)
                })
                .unwrap();
                assert!(!current.with_extension("ok").exists());
                drop(guard);
            }
            Ok("new") => {
                assert!(resume());
                fs::write(location().unwrap().with_extension("ok"), b"done").unwrap();
            }
            _ => {
                let dir = tempfile::tempdir().unwrap();
                let program = dir.path().join(if cfg!(windows) {
                    "追番 日历.exe"
                } else {
                    "追番 日历.app"
                });
                copy_test_program(&program);
                let status = Command::new(launch_path(&program))
                    .args(["--exact", TEST])
                    .env(MODE, "old")
                    .status()
                    .unwrap();
                assert!(status.success());
                let end = Instant::now() + Duration::from_secs(8);
                while Instant::now() < end && !program.with_extension("ok").exists() {
                    sleep(Duration::from_millis(100));
                }
                assert_eq!(fs::read(program.with_extension("ok")).unwrap(), b"done");
                assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
            }
        }
    }
}
