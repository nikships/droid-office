//! One sentence per process. The parent owns the timeout and final MP3
//! validation. Only the bundled Fish script is replaced by this command.
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Write},
    os::unix::fs::DirBuilderExt,
    path::Path,
};
use uuid::Uuid;

const PLAIN: &str = "933563129e564b19a115bedd57b7406a";
const MAX_AUDIO: usize = 16 * 1024 * 1024;
const JSON: &str = "application/json";
const PACK: &str = "application/msgpack";

struct Reply {
    status: u16,
    body: Vec<u8>,
}
impl Reply {
    fn success(&self) -> bool {
        (200..300).contains(&self.status)
    }
}
type Post<'a> = dyn FnMut(&str, &str, Vec<u8>) -> io::Result<Reply> + 'a;

#[cfg(target_os = "macos")]
pub fn run(voice: &str, output: &Path) -> io::Result<()> {
    use std::{env, io::Read, time::Duration};
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    let mut text = String::new();
    io::stdin().read_to_string(&mut text)?;
    let key = fs::read_to_string("api.key")?;
    let tls = TlsConfig::builder()
        .provider(TlsProvider::NativeTls)
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .proxy(None)
            .https_only(true)
            .tls_config(tls)
            .http_status_as_error(false)
            .max_redirects(0)
            .timeout_global(Some(Duration::from_secs(60)))
            .build(),
    );
    let mut post = |route: &str, mime: &str, body: Vec<u8>| {
        let mut req = agent
            .post(format!("https://api.fish.audio/{route}"))
            .header("Authorization", format!("Bearer {}", key.trim()))
            .header("Content-Type", mime);
        if route == "v1/tts" {
            req = req.header("model", "s3-pro-free");
        }
        let mut response = req.send(body.as_slice()).map_err(io::Error::other)?;
        let status = response.status();
        if status.is_redirection() {
            return Err(io::Error::other("Unexpected redirect"));
        }
        let limit = if route == "model" {
            1024 * 1024
        } else {
            MAX_AUDIO
        };
        let body = response
            .body_mut()
            .with_config()
            .limit(limit as u64)
            .read_to_vec()
            .map_err(io::Error::other)?;
        Ok(Reply {
            status: status.as_u16(),
            body,
        })
    };
    let reply = synthesize(
        Path::new("."),
        env::home_dir().as_deref(),
        voice,
        &text,
        &mut post,
    )?;
    save_audio(output, reply)
}

fn save_audio(output: &Path, reply: Reply) -> io::Result<()> {
    use std::os::unix::fs::OpenOptionsExt;
    if !reply.success() || reply.body.is_empty() || reply.body.len() > MAX_AUDIO {
        return Err(io::Error::other("Invalid audio response"));
    }
    fs::OpenOptions::new()
        .write(true)
        .mode(0o600)
        .create_new(true)
        .open(output)?
        .write_all(&reply.body)
}

fn model_id(id: &Value) -> Option<&str> {
    id.as_str()
        .filter(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

struct Clip {
    audio: Vec<u8>,
    transcript: String,
}

fn clip(dir: &Path, home: Option<&Path>, name: &str) -> io::Result<Clip> {
    if let (Ok(audio), Ok(text)) = (
        fs::read(dir.join(format!("{name}.mp3"))),
        fs::read_to_string(dir.join(format!("{name}.txt"))),
    ) {
        return Ok(Clip {
            audio,
            transcript: text.trim().into(),
        });
    }
    if !matches!(name, "logic" | "inosuke") {
        return Err(io::Error::other("Missing local Fish reference"));
    }
    let dir = home
        .ok_or_else(|| io::Error::other("No home directory"))?
        .join("fish-voices");
    let filename = format!("ref_{name}.mp3");
    let manifest: Value = serde_json::from_slice(&fs::read(dir.join("manifest.json"))?)?;
    let rows: Vec<_> = match &manifest {
        Value::Array(items) => items.iter().collect(),
        Value::Object(items) => items.values().collect(),
        _ => Vec::new(),
    };
    let text = rows
        .into_iter()
        .find(|row| {
            row["ref_audio"]
                .as_str()
                .and_then(|p| Path::new(p).file_name())
                .is_some_and(|f| f == filename.as_str())
        })
        .and_then(|row| row["ref_text"].as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| io::Error::other("Missing Fish transcript"))?;
    Ok(Clip {
        audio: fs::read(dir.join(filename))?,
        transcript: text.trim().into(),
    })
}

fn create(name: &str, clip: &Clip, post: &mut Post<'_>) -> Option<Value> {
    for visibility in ["private", "public"] {
        let boundary = format!("----DroidOffice{}", Uuid::new_v4().simple());
        let mut body = Vec::new();
        for (field, value) in [
            ("type", "tts"),
            ("title", &format!("Droid Office: {name}")),
            ("train_mode", "fast"),
            ("texts", &clip.transcript),
            ("visibility", visibility),
        ] {
            if value.is_empty() {
                continue;
            }
            write!(body,"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"\r\n\r\n{value}\r\n").ok()?;
        }
        write!(body,"--{boundary}\r\nContent-Disposition: form-data; name=\"voices\"; filename=\"{name}.mp3\"\r\nContent-Type: audio/mpeg\r\n\r\n").ok()?;
        body.extend_from_slice(&clip.audio);
        write!(body, "\r\n--{boundary}--\r\n").ok()?;
        let reply = post(
            "model",
            &format!("multipart/form-data; boundary={boundary}"),
            body,
        )
        .ok()?;
        if reply.success() {
            let model: Value = serde_json::from_slice(&reply.body).ok()?;
            if model["state"] == "failed" {
                return None;
            }
            return Some(
                json!({"id":model_id(&model["_id"])?,"visibility":model["visibility"].as_str().unwrap_or(visibility)}),
            );
        }
        // Match Fish's existing private-first policy. A network outage must
        // never make the next attempt a public model creation.
        let reason = String::from_utf8_lossy(&reply.body).to_ascii_lowercase();
        let plan_error = matches!(reply.status, 402 | 403)
            || (reply.status < 500
                && ["visibility", "subscription", "plan"]
                    .iter()
                    .any(|s| reason.contains(s)));
        if !plan_error {
            return None;
        }
    }
    None
}

// Fish accepts inline audio only in binary MessagePack. Use the same
// str32/bin32/uint32, array32 and map32 wire types as the portable script.
fn packet(text: &str, clip: &Clip) -> io::Result<Vec<u8>> {
    fn sized(buf: &mut Vec<u8>, tag: u8, data: &[u8]) -> io::Result<()> {
        let len = u32::try_from(data.len()).map_err(io::Error::other)?;
        buf.push(tag);
        buf.extend_from_slice(&len.to_be_bytes());
        buf.extend_from_slice(data);
        Ok(())
    }
    fn string(buf: &mut Vec<u8>, value: &str) -> io::Result<()> {
        sized(buf, 0xdb, value.as_bytes())
    }
    fn number(buf: &mut Vec<u8>, value: u32) {
        buf.push(0xce);
        buf.extend_from_slice(&value.to_be_bytes());
    }
    let mut buf = vec![0xdf, 0, 0, 0, 6];
    for value in ["text", text, "format", "mp3", "sample_rate"] {
        string(&mut buf, value)?;
    }
    number(&mut buf, 44100);
    for value in ["latency", "balanced", "chunk_length"] {
        string(&mut buf, value)?;
    }
    number(&mut buf, 200);
    string(&mut buf, "references")?;
    buf.extend_from_slice(&[0xdd, 0, 0, 0, 1, 0xdf, 0, 0, 0, 2]);
    string(&mut buf, "audio")?;
    sized(&mut buf, 0xc6, &clip.audio)?;
    string(&mut buf, "text")?;
    string(&mut buf, &clip.transcript)?;
    Ok(buf)
}

fn tts(post: &mut Post<'_>, text: &str, id: &str) -> io::Result<Reply> {
    post(
        "v1/tts",
        JSON,
        serde_json::to_vec(
            &json!({"text":text,"format":"mp3","sample_rate":44100,"latency":"balanced","chunk_length":200,"reference_id":id}),
        )?,
    )
}

fn synthesize(
    root: &Path,
    home: Option<&Path>,
    voice: &str,
    text: &str,
    post: &mut Post<'_>,
) -> io::Result<Reply> {
    let Some(name) = voice.strip_prefix("reference:") else {
        return tts(
            post,
            text,
            if voice == "stock:plain" { PLAIN } else { voice },
        );
    };
    if !(1..=64).contains(&name.len())
        || !name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err(io::Error::other("Invalid Fish reference name"));
    }
    let dir = root.join("references");
    let cache = dir.join(format!("{name}.model.json"));
    if let Ok(bytes) = fs::read(&cache)
        && let Ok(cached) = serde_json::from_slice::<Value>(&bytes)
        && let Some(id) = model_id(&cached["id"])
    {
        let reply = tts(post, text, id)?;
        if reply.status != 404 {
            return Ok(reply);
        }
        match fs::remove_file(&cache) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    let clip = clip(&dir, home, name)?;
    if let Some(model) = create(name, &clip, post) {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&dir)?;
        let mut tmp = tempfile::NamedTempFile::new_in(&dir)?;
        writeln!(tmp, "{model}")?;
        tmp.persist(&cache)?;
        return tts(post, text, model["id"].as_str().unwrap());
    }
    post("v1/tts", PACK, packet(text, &clip)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{Engine, engine::general_purpose::STANDARD};
    use std::os::unix::fs::PermissionsExt;

    // Same fixture and sequence as tests/fish-voice.test.ts. The transport
    // never opens a network connection or reads a real provider credential.
    const FRESH: &str = "b8db8869b560486dae07625b67a2faf2";
    const OLD: &str = "00000000000000000000000000000000";
    const SENTENCE: &str = "Here is the result.";

    fn speak(root: &Path, scenario: &str) -> Vec<String> {
        let mut calls = vec![];
        let mut post = |route: &str, mime: &str, body: Vec<u8>| {
            if route == "model" {
                let boundary = mime.strip_prefix("multipart/form-data; boundary=").unwrap();
                let form = String::from_utf8(body).unwrap();
                assert!(form.ends_with(&format!("--{boundary}--\r\n")));
                assert!(form.contains(
                    "name=\"voices\"; filename=\"test.mp3\"\r\nContent-Type: audio/mpeg\r\n\r\nID3"
                ));
                for (key, value) in [
                    ("texts", "A reference sentence."),
                    ("type", "tts"),
                    ("train_mode", "fast"),
                ] {
                    assert!(form.contains(&format!("name=\"{key}\"\r\n\r\n{value}\r\n")));
                }
                let visibility = form
                    .split("name=\"visibility\"\r\n\r\n")
                    .nth(1)
                    .unwrap()
                    .lines()
                    .next()
                    .unwrap();
                calls.push(format!("create:{visibility}"));
                if scenario == "upgrade" && visibility == "private" {
                    return Ok(Reply {
                        status: 403,
                        body: b"Upgrade your subscription for private visibility".to_vec(),
                    });
                }
                if scenario == "offline" {
                    return Ok(Reply {
                        status: 503,
                        body: vec![],
                    });
                }
                return Ok(Reply {
                    status: 201,
                    body: serde_json::to_vec(
                        &json!({"_id":FRESH,"state":"trained","visibility":visibility}),
                    )
                    .unwrap(),
                });
            }
            assert_eq!(route, "v1/tts");
            if mime == JSON {
                let request: Value = serde_json::from_slice(&body).unwrap();
                assert_eq!(request["text"], SENTENCE);
                assert_eq!(request["sample_rate"], 44100);
                let id = request["reference_id"].as_str().unwrap();
                calls.push(format!("tts:{id}"));
                if id == OLD {
                    return Ok(Reply {
                        status: 404,
                        body: vec![],
                    });
                }
            } else {
                assert_eq!(mime, PACK);
                // Generated with packet() from the bundled portable provider.
                assert_eq!(
                    STANDARD.encode(body),
                    "3wAAAAbbAAAABHRleHTbAAAAE0hlcmUgaXMgdGhlIHJlc3VsdC7bAAAABmZvcm1hdNsAAAADbXAz2wAAAAtzYW1wbGVfcmF0Zc4AAKxE2wAAAAdsYXRlbmN52wAAAAhiYWxhbmNlZNsAAAAMY2h1bmtfbGVuZ3RozgAAAMjbAAAACnJlZmVyZW5jZXPdAAAAAd8AAAAC2wAAAAVhdWRpb8YAAAADSUQz2wAAAAR0ZXh02wAAABVBIHJlZmVyZW5jZSBzZW50ZW5jZS4="
                );
                calls.push("tts:inline".into());
            }
            Ok(Reply {
                status: 200,
                body: b"ID3".to_vec(),
            })
        };
        let reply = synthesize(root, None, "reference:test", SENTENCE, &mut post).unwrap();
        let out = root.join("sentence.mp3");
        save_audio(&out, reply).unwrap();
        assert_eq!(fs::read(&out).unwrap(), b"ID3");
        assert_eq!(
            fs::metadata(&out).unwrap().permissions().mode() & 0o777,
            0o600
        );
        fs::remove_file(out).unwrap();
        calls
    }
    #[test]
    fn fish_creation_reuse_expiry_and_inline_fallback() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("references");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("test.mp3"), b"ID3").unwrap();
        fs::write(dir.join("test.txt"), "A reference sentence.\n").unwrap();
        let cache = dir.join("test.model.json");
        let tts = format!("tts:{FRESH}");
        let cached = || serde_json::from_slice::<Value>(&fs::read(&cache).unwrap()).unwrap();
        assert_eq!(speak(root.path(), ""), ["create:private", &tts]);
        assert_eq!(cached(), json!({"id":FRESH,"visibility":"private"}));
        assert_eq!(
            fs::metadata(&cache).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(speak(root.path(), ""), [tts.as_str()]);
        fs::write(&cache, json!({"id":OLD,"visibility":"private"}).to_string()).unwrap();
        assert_eq!(
            speak(root.path(), "upgrade"),
            [
                &format!("tts:{OLD}"),
                "create:private",
                "create:public",
                &tts
            ]
        );
        assert_eq!(cached(), json!({"id":FRESH,"visibility":"public"}));
        fs::remove_file(&cache).unwrap();
        assert_eq!(
            speak(root.path(), "offline"),
            ["create:private", "tts:inline"]
        );
        assert!(!cache.exists());
    }

    #[test]
    fn stock_and_reference_controls() {
        let root = tempfile::tempdir().unwrap();
        let mut post = |_: &str, _: &str, body: Vec<u8>| {
            assert_eq!(
                serde_json::from_slice::<Value>(&body).unwrap()["reference_id"],
                PLAIN
            );
            Ok(Reply {
                status: 200,
                body: b"ID3".to_vec(),
            })
        };
        assert!(synthesize(root.path(), None, "stock:plain", SENTENCE, &mut post).is_ok());
        assert!(synthesize(root.path(), None, "reference:../x", SENTENCE, &mut post).is_err());
        let dir = root.path().join("fish-voices");
        fs::create_dir(&dir).unwrap();
        fs::write(
            dir.join("manifest.json"),
            r#"{"entry":{"ref_audio":"/elsewhere/ref_logic.mp3","ref_text":" Hello "}}"#,
        )
        .unwrap();
        fs::write(dir.join("ref_logic.mp3"), b"ID3").unwrap();
        let clip = clip(root.path(), Some(root.path()), "logic").unwrap();
        assert_eq!(clip.transcript, "Hello");
        assert_eq!(clip.audio, b"ID3");
        let out = root.path().join("sentence.mp3");
        for reply in [
            Reply {
                status: 503,
                body: b"ID3".to_vec(),
            },
            Reply {
                status: 200,
                body: vec![0; MAX_AUDIO + 1],
            },
        ] {
            assert!(save_audio(&out, reply).is_err());
            assert!(!out.exists());
        }
    }
}
