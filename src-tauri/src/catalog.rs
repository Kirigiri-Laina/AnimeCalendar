use reqwest::Client;
use sha2::{Digest, Sha256};
use tauri::State;

const ROOT: &str =
    "https://raw.githubusercontent.com/Kirigiri-Laina/BangumiTimetable/main/public/data/";
const MAX_BYTES: usize = 5_000_000;

fn supported(name: &str) -> bool {
    if matches!(
        name,
        "catalog.json" | "live.json" | "enhance.json" | "seasons.json"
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
#[tauri::command]
pub async fn public_data(
    client: State<'_, Client>,
    name: String,
    hash: Option<String>,
) -> Result<String, String> {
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
    verify(&name, hash.as_deref(), &bytes)?;
    String::from_utf8(bytes).map_err(|_| "Invalid public file".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_snapshot() {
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
}
