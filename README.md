# PaperAudit

**PaperAudit** is a portable agent skill and local review dashboard for auditing scientific manuscripts against their released source code. It traces quantitative claims to the computations that produced them, records structured findings with evidence, supports independent verification, and gives reviewers a side-by-side workspace for deciding what the evidence supports.

Built on the [AuditOwl](https://github.com/PascalIversen/auditowl-neurips2025) methodology.

![PaperAudit review dashboard](docs/screenshot.png)

*Review dashboard showing a synthetic paper–code audit: cited source, highlighted PDF evidence, finding rationale, and reviewer controls.*

## Features

- **Full audit workflow** — provenance checks, result-traceability table, methodology and reproducibility checks, and structured findings.
- **Evidence-first review** — synchronized source context and PDF previews with line highlighting, syntax highlighting, and local PDF passage highlights.
- **Independent verification** — a fresh verifier session adversarially checks every finding; a second adjudicator can recheck lower-confidence outcomes.
- **Human review dashboard** — confirm, reject, or mark findings inconclusive; add notes; filter by status or keyword; sort by severity or confidence; export a Markdown referee report.
- **Local-first and offline** — review state is saved to `review.json` beside the audit, and the dashboard runs on a private loopback URL with bundled assets.
- **Practical UI** — resizable panels, light/dark themes, keyboard shortcuts, and stacked mobile layouts.

## Requirements

- Python 3.10+
- PyYAML for findings extraction (`uv run --with pyyaml python ...` or `pip install pyyaml`)
- Optional: Poppler (`pdftotext`, `pdftoppm`, `pdfinfo`) for PDF previews and evidence matching

## Install

Clone the repository and link it into your agent skill directories:

```sh
git clone https://github.com/Wytamma/paperaudit.git
cd paperaudit

mkdir -p ~/.agents/skills ~/.claude/skills
ln -s "$PWD" ~/.agents/skills/paperaudit
ln -s ~/.agents/skills/paperaudit ~/.claude/skills/paperaudit
```

The skill entry point is `SKILL.md`.

## Usage

Ask your coding agent:

> Use PaperAudit to audit this manuscript against its source code, independently verify the findings, and launch the review dashboard.

Or run the stages directly:

```sh
# Extract structured findings from an authored audit
python3 scripts/extract_findings.py "$AUDIT/audit.md" --strict --out "$AUDIT/findings.json"

# Launch the local review dashboard
python3 scripts/dashboard.py "$AUDIT"
```

The dashboard prefers `findings_verified.json`, then `findings.json`. Use `--repo /path/to/checkout` when the code checkout is outside the audit workspace, `--port` to choose a port, or `--no-open` to print the URL without opening a browser.

### Audit workspace

```text
my-audit/
├── paper.pdf                 # authoritative manuscript
├── paper_text.txt            # text copy for search/extraction
├── metadata.txt              # title and authors
├── code/                     # released source checkout(s)
├── audit.md                  # authored findings
├── findings.json             # extracted machine-readable findings
├── findings_verified.json    # independent verifier output
├── review.json               # local human decisions and notes
└── _audit_code/              # reproducible checks run against the paper
```

### Review dashboard

- Drag the dividers to resize panels; double-click or press Enter to reset.
- Use `/` to search findings and `J`/`K` to move between them.
- Use `C`, `X`, and `I` to confirm, reject, or mark a finding inconclusive.
- Switch themes with the moon/sun button.
- Open **Report** to review confirmed, pending, rejected, and inconclusive findings, then export the referee report as Markdown.

## Verification and reporting

PaperAudit keeps automated verification separate from human judgment:

1. The auditor traces claims and writes evidence-linked findings in `audit.md`.
2. A fresh verifier session challenges each finding and writes `findings_verified.json`.
3. A human reviews the evidence in the dashboard and records decisions in `review.json`.
4. The Markdown referee report is exported for editing and review before sharing.

## Credits and licenses

PaperAudit builds on the AuditOwl methodology by Pascal Iversen, Ferdous Nasri, Bernhard Y. Renard, and Katharina Baum:

- [AuditOwl repository](https://github.com/PascalIversen/auditowl-neurips2025)
- [Evaluating the evidence trace of NeurIPS 2025 contributions with agentic code auditing](https://openreview.net/forum?id=xjCJY8Xxcm), TMLR (2026)

The four bundled AuditOwl prompts and schema in `references/` are unmodified and licensed under [CC BY 4.0](LICENSE-CC-BY-4.0.txt). The upstream Python extractor is [MIT licensed](LICENSE). Syntax highlighting uses [PrismJS 1.30.0](https://prismjs.com/), © 2012 Lea Verou, under the [MIT license](LICENSE-Prism). Third-party papers and source code remain the property of their authors.
