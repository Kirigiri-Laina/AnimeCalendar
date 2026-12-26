use reqwest::{Client, Method, Url};
use serde::Serialize;
use tauri::State;

#[derive(Serialize)]
pub struct Reply {
    status: u16,
    body: String,
}

// 请求只能到达 Bangumi 的两个 API。写操作限于当前账号的收藏和进度。
fn endpoint(service: &str, path: &str, method: &Method) -> Result<Url, String> {
    let base = match service {
        "bgm" => "https://api.bgm.tv",
        "p1" => "https://next.bgm.tv/p1",
        _ => return Err("Unknown service".into()),
    };
    let route = path.split('?').next().unwrap_or_default();
    let id = |s: &str| !s.is_empty() && s.len() <= 10 && s.bytes().all(|b| b.is_ascii_digit());
    let user = |s: &str| {
        !s.is_empty()
            && s.len() <= 64
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    };
    let parts: Vec<_> = route.split('/').collect();
    let allowed = match (service, method.as_str(), parts.as_slice()) {
        ("bgm", "GET", ["", "calendar"] | ["", "v0", "me"]) => true,
        ("bgm", "GET", ["", "v0", "subjects", n] | ["", "v0", "subjects", n, "characters"]) => {
            id(n)
        }
        ("bgm", "GET", ["", "v0", "users", u, "collections"]) => user(u),
        ("bgm", "GET", ["", "v0", "users", u, "collections", n]) => user(u) && id(n),
        ("bgm", "POST" | "PATCH", ["", "v0", "users", "-", "collections", n]) => id(n),
        ("bgm", "GET" | "PATCH", ["", "v0", "users", "-", "collections", n, "episodes"]) => id(n),
        ("p1", "GET", ["", "me"] | ["", "collections", "subjects"]) => true,
        (
            "p1",
            "GET",
            ["", "users", u, "collections", "subjects"] | ["", "users", u, "timeline"],
        ) => user(u),
        ("p1", "GET", ["", "subjects", n] | ["", "subjects", n, "characters"]) => id(n),
        _ => false,
    };
    if !allowed || path.len() > 2048 || path.contains('#') {
        return Err("Unsupported Bangumi route".into());
    }
    Url::parse(&format!("{base}{path}")).map_err(|_| "Invalid URL".into())
}

#[tauri::command]
pub async fn request(
    client: State<'_, Client>,
    service: String,
    path: String,
    method: String,
    authorization: Option<String>,
    body: Option<String>,
) -> Result<Reply, String> {
    let verb = Method::from_bytes(method.as_bytes()).map_err(|_| "Invalid method")?;
    let url = endpoint(&service, &path, &verb)?;
    let mut req = client
        .request(verb, url)
        .header("Accept", "application/json");
    if let Some(value) = authorization {
        req = req.header("Authorization", value);
    }
    if let Some(data) = body {
        req = req.header("Content-Type", "application/json").body(data);
    }
    let response = req.send().await.map_err(|e| {
        if e.is_timeout() {
            "Bangumi timeout"
        } else {
            "Cannot connect to Bangumi"
        }
    })?;
    let status = response.status().as_u16();
    let body = response
        .text()
        .await
        .map_err(|_| "Cannot read Bangumi response")?;
    Ok(Reply { status, body })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desktop_routes() {
        let url = endpoint("p1", "/users/abc-1/timeline?limit=20", &Method::GET).unwrap();
        assert_eq!(
            url.as_str(),
            "https://next.bgm.tv/p1/users/abc-1/timeline?limit=20"
        );
        assert!(endpoint(
            "bgm",
            "/v0/users/-/collections/619074/episodes",
            &Method::PATCH
        )
        .is_ok());
        assert!(endpoint("bgm", "/v0/users/other/collections/619074", &Method::POST).is_err());
        assert!(endpoint("bgm", "/v0/users/-/collections/619074", &Method::PATCH).is_ok());
        assert!(endpoint("p1", "/collections/subjects/619074", &Method::PATCH).is_err());
        assert!(endpoint("p1", "/users/a/timeline", &Method::PUT).is_err());
        assert!(endpoint("bgm", "https://example.org", &Method::GET).is_err());
    }
}
