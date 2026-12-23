//! Provider installation prompts are generated from fixed model identifiers.
//! User descriptions remain quoted text.
use super::*;

pub(super) fn setup(p: &V) -> Reply {
    let root = p["root"].as_str().ok_or("Missing provider directory.")?;
    let target = if let Some(local) = p["local"].as_str() {
        let model = match local {
            "kokoro" => "Kokoro (mlx-community/Kokoro-82M-bf16; neutral stock voices)",
            "drama-3" => {
                "Drama 3 (mlx-community/fish-audio-drama-3-4bit; reference clips; may not synthesize in real time)"
            }
            _ => return Err("Unknown local voice model.".into()),
        };
        format!(
            "Install the optional Apple Silicon local MLX-Audio model {model}. Use the provider ID {local}."
        )
    } else {
        format!(
            "Set up a voice provider or model with the owner. Requested setup: {}",
            p["description"]
        )
    };
    Ok(V::String([
        target,
        format!("Work in your own worktree. Do not modify its shared checkout or commit credentials or provider files. The office-wide provider directory is {root}."),
        "Talk with the owner to determine the model, voices, tag/SSML support and how they want to supply the key. Ask them to put any credential in a mode 0600 file in the provider directory; do not ask them to paste it into chat or print a key in terminal output. Never read other provider credentials.".into(),
        "Install a private directory named with a lowercase letters, numbers and hyphens identifier starting with a letter. Write provider.json with id (same as the directory name), name, format (mp3 or wav), integer sampleRate, and boolean wordTimestamps. Write notes.md with concise speech markup rules.".into(),
        "Write an executable synth script. Its arguments are voice ID and the absolute output filename, and it reads UTF-8 text to speak from standard input. The working directory is the provider directory. It must write one complete audio file at the requested path. For wordTimestamps, also write <output>.words.json with an ordered array of {text,startMs,endMs} for fully spoken words, with times relative to audio start. Include no secrets in synth output or diagnostics.".into(),
        "Run the synth script locally with a short test phrase and verify the audio is playable. Tell the owner the provider ID and a usable voice ID, and ask them to listen using Try voice in Settings → Voice. Fix failures with the owner before reporting completion.".into(),
    ].join("\n\n")))
}

fn local_available(p: &V) -> bool {
    p["platform"] == "darwin" && p["arch"] == "arm64"
}

pub(super) fn call(action: &str, p: V) -> Reply {
    match action {
        "provider.setup" => setup(&p),
        "provider.config" => {
            let mut profile = p["selected"].clone();
            let provider = &p["provider"];
            if !profile.is_object() {
                return Ok(json!({"error":"Choose a voice profile in Settings → Voice."}));
            }
            if provider["ready"] != true || provider["id"] != profile["provider"] {
                return Ok(
                    json!({"error":"Set up the selected voice provider in Settings → Voice to make a call."}),
                );
            }
            profile["providerNotes"] = V::String(
                [&provider["notes"], &profile["providerNotes"]]
                    .into_iter()
                    .filter_map(V::as_str)
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n\n"),
            );
            Ok(json!({"profile":profile,"provider":provider,"model":p["model"]}))
        }
        "provider.models" => {
            let list = p["models"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|m| {
                    local_available(&p)
                        && !p["providers"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .any(|v| v["ready"] == true && v["id"] == m["id"])
                })
                .map(|m| m["id"].clone())
                .collect();
            Ok(V::Array(list))
        }
        "provider.floor" => {
            if p["ready"] != true {
                return Ok(
                    json!({"error":"Install and sign in to Droid from Settings → Connections before hiring a setup worker."}),
                );
            }
            if !p["local"].is_null() && !local_available(&p) {
                return Ok(json!({"error":"Local voice models need a Mac with Apple silicon."}));
            }
            let mut floors = p["floors"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|f| f["plain"] != true);
            let Some(floor) = floors
                .clone()
                .find(|f| f["id"] == p["current"])
                .or_else(|| floors.next())
            else {
                return Ok(
                    json!({"error":"Open a git project floor where the setup worker can use its own worktree."}),
                );
            };
            Ok(json!({"floorId":floor["id"]}))
        }
        _ => Err("Unknown voice provider command.".into()),
    }
}
