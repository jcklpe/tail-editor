use std::process::Command;

#[test]
fn cli_list_duplicate_delete_and_import_media() {
    let dir = tempfile::tempdir().unwrap();
    let bin = env!("CARGO_BIN_EXE_tailless-cli");

    let created = Command::new(bin)
        .args(["new", dir.path().to_str().unwrap(), "--title", "CLI Check", "--kind", "post"])
        .output()
        .unwrap();
    assert!(created.status.success(), "{}", String::from_utf8_lossy(&created.stderr));
    let created_json: serde_json::Value = serde_json::from_slice(&created.stdout).unwrap();
    let path = created_json["path"].as_str().unwrap();

    let dup = Command::new(bin).args(["duplicate", path]).output().unwrap();
    assert!(dup.status.success());
    let dup_json: serde_json::Value = serde_json::from_slice(&dup.stdout).unwrap();
    let dup_path = dup_json["path"].as_str().unwrap();

    let list = Command::new(bin).args(["list", dir.path().to_str().unwrap()]).output().unwrap();
    assert!(list.status.success());
    let list_json: serde_json::Value = serde_json::from_slice(&list.stdout).unwrap();
    assert_eq!(list_json.as_array().unwrap().len(), 2);

    let del = Command::new(bin).args(["delete", dup_path]).output().unwrap();
    assert!(del.status.success());

    let src_img = dir.path().join("sample.png");
    let mut png = Vec::from(*b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR");
    png.extend_from_slice(&8u32.to_be_bytes());
    png.extend_from_slice(&8u32.to_be_bytes());
    png.extend_from_slice(&[8, 6, 0, 0, 0]);
    std::fs::write(&src_img, png).unwrap();

    let imported = Command::new(bin)
        .args(["import-media", dir.path().to_str().unwrap(), src_img.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(imported.status.success());
    let media_json: serde_json::Value = serde_json::from_slice(&imported.stdout).unwrap();
    assert_eq!(media_json["width"], 8);
    assert_eq!(media_json["height"], 8);
}
