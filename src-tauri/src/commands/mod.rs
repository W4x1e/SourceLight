//! The commands the interface calls, by area.
//!
//! Each is listed in `specta_builder` in `lib.rs`, which also generates their
//! TypeScript bindings. Helpers more than one area uses are in [`common`].

pub(crate) mod ai;
pub(crate) mod app;
pub(crate) mod backups;
pub(crate) mod browse;
pub(crate) mod collections;
pub(crate) mod colours;
pub(crate) mod common;
pub(crate) mod cull;
pub(crate) mod develop;
pub(crate) mod export;
pub(crate) mod import;
pub(crate) mod library;
pub(crate) mod masks;
pub(crate) mod metadata;
pub(crate) mod people;
pub(crate) mod phone;
pub(crate) mod places;
pub(crate) mod presets;
pub(crate) mod protocols;
pub(crate) mod render;
pub(crate) mod sidecars;
pub(crate) mod tagging;

#[cfg(test)]
mod tests {
    use std::path::Path;

    /// Every change to photos' keywords, places and times that Undo can't take
    /// back leaves a marker for it to stop at. One that leaves none lets Undo
    /// reach past it, and take back an older rating nobody asked about.
    #[test]
    fn changes_undo_cannot_take_back_stop_it() {
        let src = [include_str!("metadata.rs"), include_str!("places.rs")].join("\n");
        for name in [
            "add_tag",
            "remove_tag",
            "paste_location",
            "paste_keywords",
            "set_capture_time",
            "use_sidecar_times",
            "revert_capture_time",
            "set_iptc_field",
            "apply_iptc_template",
            "add_folder_keywords",
            "remove_folder_keywords",
            "confirm_keywords",
            "rename_keyword",
            "delete_keyword",
            "clear_place",
            "assign_place",
            "name_trip",
            "merge_places",
            "delete_place",
        ] {
            let body = src
                .split_once(&format!("fn {name}("))
                .and_then(|(_, after)| after.split("\n}\n").next())
                .unwrap_or_else(|| panic!("no command {name}"));
            assert!(body.contains("beyond_undo"), "{name} leaves Undo no marker");
        }
    }

    /// A plain `#[tauri::command]` on a sync fn runs on the main thread, and
    /// the window waits for it. This lists every such command that
    /// takes the develop lock, decodes a file or backs the catalogue up, and
    /// fails on any not named here — each of which is either cheap, an edit
    /// that must apply in order with the others, or drawing to the window's
    /// own surface.
    #[test]
    fn no_new_heavy_command_runs_on_the_main_thread() {
        const ALLOWED: &[&str] = &[
            // Edits, applied in order: see ARCHITECTURE.md.
            "set_develop_stack",
            "reset_develop",
            "develop_remove_erase",
            "develop_undo",
            "redo_develop",
            "develop_go_to",
            "develop_auto_tone",
            "develop_auto_wb",
            "develop_auto_all",
            "pick_wb_develop",
            "apply_preset",
            "paste_settings",
            "paste_settings_from",
            "save_develop_as_copy",
            "save_preset",
            "close_develop",
            // The direct surface is the window's: AppKit wants its thread.
            "render_direct",
            "probe_direct",
        ];
        // Every command module, read as one.
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/commands");
        let src = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
            .collect::<Vec<_>>()
            .join("\n")
            .replace("pub(crate) fn ", "fn ");
        let mut heavy = Vec::new();
        let mut rest = src.as_str();
        while let Some(at) = rest.find("#[tauri::command]\n#[specta::specta]\nfn ") {
            let after = &rest[at + "#[tauri::command]\n#[specta::specta]\nfn ".len()..];
            let name: String = after
                .chars()
                .take_while(|c| c.is_alphanumeric() || *c == '_')
                .collect();
            // The body, to the next command or item at column 0.
            let body = after.split("\n}\n").next().unwrap_or("");
            // A backup copies the whole catalogue.
            if (body.contains("with_develop(")
                || body.contains("edit_open(")
                || body.contains("LibRawDecoder")
                || body.contains("raster::load")
                || body.contains("backup::create"))
                && !ALLOWED.contains(&name.as_str())
            {
                heavy.push(name);
            }
            rest = after;
        }
        assert!(
            heavy.is_empty(),
            "heavy sync commands: {heavy:?} — make them #[tauri::command(async)]"
        );
    }

    /// Every command that changes the open edit is refused when it was made
    /// for another photo. One that named none would put a photo's edit on the
    /// next one, opened under it.
    #[test]
    fn every_change_to_the_edit_names_its_photo() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/commands");
        let mut checked = 0;
        for file in ["develop.rs", "masks.rs", "presets.rs"] {
            let src = std::fs::read_to_string(dir.join(file)).unwrap();
            for command in src.split("#[tauri::command").skip(1) {
                let body = command.split("\n}\n").next().unwrap_or("");
                if ["edit_open(", "erase_if(", "run_denoise("]
                    .iter()
                    .any(|f| body.contains(f))
                {
                    checked += 1;
                    let name = body.split("fn ").nth(1).and_then(|r| r.split('(').next());
                    assert!(body.contains("photo_id: i32"), "{file}: {name:?}");
                }
            }
        }
        assert!(checked >= 15, "found only {checked}");
    }
}
