use crate::sidebar::AppCore;
use serde_json::{json, Value};
use std::{collections::HashSet, sync::Arc};

const BAIDU: &str = "https://top.baidu.com/api/board?platform=pc&tab=realtime";
const ITHOME: &str = "https://api.ithome.com/json/newslist/rank";
const ZHIHU: &str = "https://api.zhihu.com/topstory/hot-lists/total?limit=100";
const BOARDS: [(&str, &str); 4] = [
    ("channel48rank", "48小时榜"),
    ("channelweekhotrank", "周热榜"),
    ("channelmonthrank", "月热榜"),
    ("channelweekcommentrank", "周评论榜"),
];

// 只接收频道名，插件不能通过宿主请求任意地址。
#[tauri::command]
pub async fn official_hotboard(
    core: tauri::State<'_, Arc<AppCore>>,
    channel: String,
) -> Result<Vec<Value>, String> {
    fetch(&core.native_data.http, &channel).await
}

async fn fetch(client: &reqwest::Client, channel: &str) -> Result<Vec<Value>, String> {
    let (url, parse): (&str, fn(&Value) -> Vec<Value>) = match channel {
        "baidu" => (BAIDU, baidu),
        "ithome" => (ITHOME, ithome),
        "zhihu" => (ZHIHU, zhihu),
        _ => return Err("不支持的热榜频道".into()),
    };
    let response = client.get(url).send().await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| e.to_string())?;
    let data = response.json::<Value>().await.map_err(|e| e.to_string())?;
    let items = parse(&data);
    if items.is_empty() {
        return Err("官方热榜暂无可用条目".into());
    }
    Ok(items)
}

fn zhihu(data: &Value) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    let Some(rows) = data["data"].as_array() else { return items };
    for row in rows {
        let target = &row["target"];
        if target["type"] != "question" { continue; }
        let Some(title) = target["title"].as_str().map(str::trim).filter(|s| !s.is_empty()) else { continue };
        // 问题 ID 可能超过 JavaScript 的安全整数范围，直接在 Rust 中拼出网页链接。
        let id = target["id"].as_u64().or_else(|| target["id"].as_str()?.parse().ok());
        let Some(id) = id.filter(|id| *id > 0 && seen.insert(*id)) else { continue };
        items.push(json!({
            "title": title,
            "url": format!("https://www.zhihu.com/question/{id}"),
            "hot_value_desc": row["detail_text"].as_str().unwrap_or_default()
        }));
    }
    items
}

fn baidu(data: &Value) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for row in data.pointer("/data/cards/0/content").and_then(Value::as_array).into_iter().flatten() {
        let Some(word) = row["word"].as_str().map(str::trim).filter(|s| !s.is_empty()) else { continue };
        if !seen.insert(word) { continue; }
        let url = row["url"].as_str().filter(|s| s.starts_with("https://www.baidu.com/"));
        items.push(json!({ "title": word, "url": url, "hot_value": row["hotScore"] }));
    }
    items
}

fn ithome(data: &Value) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for (key, source) in BOARDS {
        let Some(rows) = data[key].as_array() else { continue };
        for row in rows {
            let id = row["newsid"].as_u64().or_else(|| row["newsid"].as_str()?.parse().ok());
            let Some(id) = id.filter(|id| *id > 0) else { continue };
            let Some(title) = row["title"].as_str().map(str::trim).filter(|s| !s.is_empty()) else { continue };
            let Some(path) = row["url"].as_str() else { continue };
            let url = if path.starts_with('/') && !path.starts_with("//") {
                format!("https://www.ithome.com{path}")
            } else if path.starts_with("https://www.ithome.com/") {
                path.to_owned()
            } else {
                continue;
            };
            // 先校验再去重，靠前榜单的残缺条目不占用后续可用文章的位置。
            if seen.insert(id) {
                items.push(json!({ "title": title, "url": url, "source": source }));
            }
        }
    }
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zhihu_preserves_order_and_large_question_ids() {
        let rows = zhihu(&json!({"data":[
            {"target":{"type":"question","id":2119833953964253442_u64,"title":" 甲 "},"detail_text":"1094 万热度"},
            {"target":{"type":"question","id":"2119833953964253442","title":"重复"}},
            {"target":{"type":"article","id":1,"title":"非问题"}},
            {"target":{"type":"question","id":2,"title":" "}},
            {"target":{"type":"question","id":"2","title":"乙"}},
            {"target":{"type":"question","id":0,"title":"无效"}}
        ]}));
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["title"], "甲");
        assert_eq!(rows[0]["url"], "https://www.zhihu.com/question/2119833953964253442");
        assert_eq!(rows[0]["hot_value_desc"], "1094 万热度");
        assert_eq!(rows[1]["url"], "https://www.zhihu.com/question/2");
        assert!(zhihu(&json!({"data":null})).is_empty());
    }

    #[test]
    fn baidu_keeps_all_terms_in_order() {
        let mut rows: Vec<_> = (1..=50).map(|i| json!({"word": format!("词条{i}"), "hotScore": i})).collect();
        rows.push(json!({"word":" 词条1 "}));
        rows.push(json!({"word":" "}));
        let list = baidu(&json!({"data":{"cards":[{"content":rows}]}}));
        assert_eq!(list.len(), 50);
        assert_eq!(list[49]["title"], "词条50");
        assert_eq!(list[49]["hot_value"], 50);
    }

    #[test]
    fn ithome_deduplicates_across_boards_after_validation() {
        let list = ithome(&json!({
            "channel48rank":[{"newsid":1,"title":"甲","url":"/1.htm"},{"newsid":2,"title":"乙","url":"//example.org"}],
            "channelweekhotrank":[{"newsid":"1","title":"甲改名","url":"/1.htm"},{"newsid":2,"title":"乙","url":"/2.htm"}],
            "channelmonthrank":[{"newsid":3,"title":"丙","url":"https://www.ithome.com/3.htm"}],
            "channelweekcommentrank":[{"newsid":4,"title":"丁","url":"/4.htm"}]
        }));
        assert_eq!(list.len(), 4);
        assert_eq!(list[0]["title"], "甲");
        assert_eq!(list[1]["url"], "https://www.ithome.com/2.htm");
        for (row, (_, source)) in list.iter().zip(BOARDS) {
            assert_eq!(row["source"], source);
        }
    }

    #[tokio::test]
    #[ignore = "需要访问知乎、百度和 IT之家官方接口"]
    async fn live_official_boards() {
        let service = super::super::native_data::NativeDataService::new();
        for channel in ["zhihu", "baidu", "ithome"] {
            let items = fetch(&service.http, channel).await.unwrap();
            let urls: HashSet<_> = items.iter().filter_map(|v| v["url"].as_str()).collect();
            println!("{channel} 条目={} 不同链接={}", items.len(), urls.len());
            assert_eq!(urls.len(), items.len());
            if channel == "ithome" {
                for (_, name) in BOARDS {
                    println!("{name} {}", items.iter().filter(|v| v["source"] == name).count());
                }
            }
        }
    }
}
