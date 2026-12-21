use anyhow::{Context, Result, ensure};
use scraper::{ElementRef, Html, Selector};
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
pub struct Sample {
    pub input: String,
    pub output: String,
}

#[derive(Default, Deserialize, Serialize)]
pub struct Statement {
    pub time: String,
    pub memory: String,
    pub body: String,
    pub input: String,
    pub output: String,
    pub samples: Vec<Sample>,
    pub note: String,
}

// The Bun cache contains HTML with the original TeX in data-tex, not raw CF HTML.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyStatement {
    time_limit: String,
    memory_limit: String,
    statement_html: String,
    input_html: String,
    output_html: String,
    samples: Vec<Sample>,
    note_html: String,
}

fn has_class(el: ElementRef<'_>, name: &str) -> bool {
    el.value().classes().any(|s| s == name)
}

// Walk the DOM rather than stripping tags: a sample may use divs, BRs or literal newlines.
fn append(el: ElementRef<'_>, text: &mut String, pre: bool) {
    let tag = el.value().name();
    if matches!(tag, "script" | "style")
        || has_class(el, "section-title")
        || has_class(el, "property-title")
    {
        return;
    }
    if let Some(tex) = el.attr("data-tex") {
        text.push_str(tex);
        return; // Do not duplicate KaTeX's visual and accessibility subtrees.
    }
    match tag {
        "br" => text.push('\n'),
        "li" => text.push_str("• "),
        "img" => text.push_str("[插图请查看原题]"),
        _ => {}
    }
    for node in el.children() {
        if let Some(value) = node.value().as_text() {
            text.push_str(value);
        } else if let Some(child) = ElementRef::wrap(node) {
            append(child, text, pre);
        }
    }
    match tag {
        "p" | "div" | "li" | "tr" => text.push('\n'),
        "td" if !pre => text.push(' '),
        _ => {}
    }
}

fn plain(el: ElementRef<'_>) -> String {
    let mut text = String::new();
    let pre = el.value().name() == "pre";
    append(el, &mut text, pre);
    if pre {
        return text.trim_matches(['\r', '\n']).to_string();
    }
    text.lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
        .replace("$$$", "")
}

// Text-only fallback: replace whole TeX control words, never prefixes of
// unknown commands. Keep the unmodified source for cache and translation.
pub fn display_math(source: &str) -> String {
    let mut parts = source.split('\\');
    let mut out = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let end = part.bytes().take_while(u8::is_ascii_alphabetic).count();
        let (command, rest) = part.split_at(end);
        let symbol = match command {
            "le" | "leq" => "≤",
            "ge" | "geq" => "≥",
            "ne" | "neq" => "≠",
            "cdot" => "·",
            "times" => "×",
            "div" => "÷",
            "pm" => "±",
            "dots" | "ldots" => "…",
            "cdots" => "⋯",
            "infty" => "∞",
            "lfloor" => "⌊",
            "rfloor" => "⌋",
            "lceil" => "⌈",
            "rceil" => "⌉",
            "in" => "∈",
            "notin" => "∉",
            "sum" => "∑",
            "bmod" => "mod",
            "to" | "rightarrow" => "→",
            "leftarrow" => "←",
            "oplus" => "⊕",
            _ => {
                out.push('\\');
                command
            }
        };
        out.push_str(symbol);
        out.push_str(rest);
    }
    out
}

impl From<LegacyStatement> for Statement {
    fn from(old: LegacyStatement) -> Self {
        let fragment = |s: &str| plain(Html::parse_fragment(s).root_element());
        Self {
            time: old.time_limit,
            memory: old.memory_limit,
            body: fragment(&old.statement_html),
            input: fragment(&old.input_html),
            output: fragment(&old.output_html),
            note: fragment(&old.note_html),
            samples: old.samples,
        }
    }
}

impl Statement {
    pub fn parse(html: &str) -> Result<Self> {
        let doc = Html::parse_document(html);
        let root = doc
            .select(&Selector::parse(".problem-statement").unwrap())
            .next()
            .context("未找到题面，可能需要在浏览器中验证。可打开原题或粘贴题面。")?;
        let get = |selector: &str| {
            root.select(&Selector::parse(selector).unwrap())
                .next()
                .map(plain)
                .unwrap_or_default()
        };
        let mut paragraphs = Vec::new();
        for el in root.child_elements() {
            if [
                "header",
                "input-specification",
                "output-specification",
                "sample-tests",
                "note",
            ]
            .iter()
            .any(|name| has_class(el, name))
            {
                continue;
            }
            paragraphs.push(plain(el));
        }
        let body = paragraphs.join("\n\n");
        ensure!(!body.trim().is_empty(), "题面内容为空，请打开原题");
        let samples = root
            .select(&Selector::parse(".sample-tests pre").unwrap())
            .map(plain)
            .collect::<Vec<_>>()
            .chunks(2)
            .map(|s| Sample {
                input: s[0].clone(),
                output: s.get(1).cloned().unwrap_or_default(),
            })
            .collect();
        Ok(Self {
            time: get(".time-limit"),
            memory: get(".memory-limit"),
            body,
            input: get(".input-specification"),
            output: get(".output-specification"),
            samples,
            note: get(".note"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn math_substitution_never_consumes_longer_commands() {
        assert_eq!(
            display_math(r"x \le y \leq z, \left(x\right) \in S"),
            r"x ≤ y ≤ z, \left(x\right) ∈ S"
        );
    }

    #[test]
    fn cf_sections_samples_and_math() {
        let s = Statement::parse(r#"<div class="problem-statement">
            <div class="header"><div class="time-limit"><div class="property-title">Time</div>1 second</div></div>
            <div><p>Test $$$a &lt; b$$$.</p><p>2</p></div>
            <div class="input-specification"><div class="section-title">Input</div><p>n</p></div>
            <div class="sample-tests"><pre><div> 1</div><div>2</div></pre><pre>A<br />B</pre></div>
            <div class="note"><p>Hi</p></div></div>"#).unwrap();
        assert_eq!(s.time, "1 second");
        assert_eq!(s.body, "Test a < b.\n\n2");
        assert_eq!(s.input, "n");
        assert_eq!(s.samples[0].input, " 1\n2");
        assert_eq!(s.samples[0].output, "A\nB");
        assert_eq!(s.note, "Hi");
    }

    #[test]
    fn legacy_katex_is_not_duplicated_and_challenges_are_not_cached() {
        let old: LegacyStatement = serde_json::from_value(serde_json::json!({
            "timeLimit":"", "memoryLimit":"", "inputHtml":"", "outputHtml":"", "noteHtml":"", "samples":[],
            "statementHtml":"<p>Given <span data-tex='n &gt; 0'><span>n</span>junk</span>.</p>"
        })).unwrap();
        assert_eq!(Statement::from(old).body, "Given n > 0.");
        assert!(Statement::parse("<title>Just a moment...</title>").is_err());
    }
}
