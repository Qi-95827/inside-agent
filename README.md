<div align="center">

# InsideAgent 2.2

### Learn how an agent harness works by tracing a real run — now with interactive contrast & zero-key local harness demo

**English** | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml)
[![Java 21](https://img.shields.io/badge/Java-21-orange.svg)](https://openjdk.org/)
[![Spring Boot 3.5](https://img.shields.io/badge/Spring%20Boot-3.5-brightgreen.svg)](https://spring.io/projects/spring-boot)
[![React 19 + TS](https://img.shields.io/badge/React%2019-TypeScript-61dafb.svg)](https://react.dev/)
[![AgentScope](https://img.shields.io/badge/AgentScope-Java%202.0-blue.svg)](https://github.com/agentscope-ai/agentscope-java)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**Two successful writes. How many times did the file change?** In this shipping lesson, only the first write changed the file. Open either receipt to compare versions and trace what reached the next model call.

![InsideAgent 2.1 shipping lesson in Chinese showing one change across two successful writes](docs/images/readme/v21-shipping-outcome.png)

</div>

---

## What to explore first

InsideAgent is an interactive lab for developers learning how a harness coordinates models, tools, permissions and context. Try it **immediately with zero API key** via the built-in local deterministic harness demo (`builtin-demo-harness`), or connect your own cloud model (BYOK) / local Ollama. Every lesson runs in a real isolated Git workspace with real tool gateway CAS checks and a verifiable evidence ledger.

1. **Check the outcome & inline diff.** Compare successful writes, content changes, and readbacks, and expand the in-place Before/After line diff on write cards (`W01`/`S05`). Behavioral verification stays honestly marked unknown without evidence for that version.
2. **Trace data across rounds.** Click **Follow this result** to highlight verified upstream/downstream steps along confirmed evidence links — never guessed by text similarity — and inspect semantic table previews & raw retained slices side by side.
3. **Inspect all 9 harness mechanisms.** Open the **2.2 Interactive Teaching Contrast** (enabled by default, synced live with the right-hand inspector) to compare S01–S09 decisions — including context compaction stages/segment budgets, memory retrieval candidates/drops, cost/checkpoint ledgers, and read-only subagent delegation audits — or run zero-side-effect local counterfactual experiments (`E01`/`E02`).

The 2.2 reader builds contrast cards, blind transfer checks (`activities-v1`), and mechanism facts deterministically from recorded actions and verified links without another model call. It separates model responses from execution evidence and preserves uncertainty when a tool or link is missing.

[2.2 Handover & Verification Matrix](docs/交接/InsideAgent_2.2/README.md) · [2.2 Detailed Design](docs/详细设计/InsideAgent_2.2/README.md) · [2.1 Product & Rules](docs/产品文档/InsideAgent_2.1/README.md) (Chinese)

## Quick Start

### Prerequisites

- **Java 21** (JDK 21+)
- **Maven 3.9+**
- **Node.js 20+**
- **Git** (for isolated lesson sandboxes & worktrees)
- *Optional*: **Docker** (for PostgreSQL 16 + `pgvector` or container deployment)

### Option A: Local Source Setup (Default Zero-Config H2 Database)

```bash
git clone https://github.com/Qi-95827/inside-agent.git
cd inside-agent

# 1. Build the React frontend into static assets
cd frontend/user-workbench
npm ci
npm run build

# 2. Return to repository root and start Spring Boot (default H2 embedded DB)
cd ../..
mvn spring-boot:run
```

Open **http://127.0.0.1:8088**, initialize your local admin account, and you will land directly on the **Learning Home**.

### Option B: Docker

```bash
git clone https://github.com/Qi-95827/inside-agent.git
cd inside-agent

docker build -t inside-agent .
docker run --rm -p 127.0.0.1:8088:8088 -v inside-agent-data:/app/data inside-agent
```

> Always bind to loopback (`127.0.0.1:8088:8088`). `LocalOriginFilter` enforces strict loopback `Host` and `Origin` checks.

### Optional: PostgreSQL 16 + `pgvector`

H2 (`Flyway V1–V28`) works out of the box with zero setup. To use PostgreSQL 16 + `pgvector` (`Flyway V1–V18`), start the bundled database container and follow [PGVector Deployment Guide](docs/开发记录/PGVector切换与部署指南.md):

```bash
docker compose up -d postgres
```

---

## Connect a Real Model & Run Your First Lesson

InsideAgent supports three explicit launch paths on the home screen:

1. **Try without API Key (Built-in Local Deterministic Harness)**: One click on the home screen (`builtin-demo-harness`) launches `shipping-v1` or `activities-v1` with **zero outbound calls and zero API cost**, while still executing the real isolated Git workspace, `WorkflowScheduler`, `ToolGateway` CAS checks, and 2.2 evidence ledger. Clearly labeled as a local deterministic demo model — never disguised as a cloud LLM.
2. **Cloud API Key (BYOK)**: Choose an OpenAI-compatible provider (e.g., DeepSeek, OpenAI, Qwen), enter your own API key (encrypted locally with AES-256-GCM), and select a **tool-calling capable** model.
3. **Local Ollama (Loopback)**: Point to your local Ollama server (e.g., `http://127.0.0.1:11434/v1`) with an installed model that supports function/tool calling (e.g., `qwen2.5-coder:7b`). No cloud key or cloud API fees — runs on your local hardware.

> **Zero Hidden Calls**: Saving a connection **never** probes the network automatically. Connectivity is tested only when you explicitly click **Test Connection**. Without a connected model, you can still explore architecture principles and inspect your own past runs.

![Home: Model Connection & Lesson 1 Preview](docs/images/readme/v2-en-01-home.png)

### Lesson 1: `shipping-v1` (Writable Isolated Sandbox)
- Before launching, the preview explicitly discloses the goal (`shipping([]) === 0`, non-empty `8`), the exact writable scope (`shipping.js` only), isolated Git sandbox initialization, model endpoint class, and round/tool/time limits.
- Click **Start Lesson 1 with this model** to create a fresh isolated Git repository and run a real multi-turn workflow.

### Transfer Exercise: `activities-v1` (Read-Only Sandbox, Zero Hints)
- Switch to `activities.json` on the home screen to test your understanding on an unfamiliar read-only task: locate the model's read request, verify the platform execution receipt and next-turn consumption, and predict what breaks if read permission is revoked.

---

## Learning workflow (additional screenshots from 2.0)

### 1. Single-Step Causal Reader & Module Chain
Follow every real step with live/pinned reading decoupling (`FOLLOW` vs `PIN`). Inspect the module chain, why each mechanism exists, its design boundaries, and exact Java source symbol.

### 2. Full Retained Payload Reader & Cross-Turn Diff
Click **Unpack full turn** to inspect complete authorized payloads with a left block directory, formatted JSON / raw retained text / collapsible tree views, streaming byte-range literal search, and cross-turn common-prefix folding.

![Full Payload Reader Modal](docs/images/readme/v2-en-03-payload-modal.png)

### 3. Zero-Side-Effect Local Counterfactual Experiments
Open the **Experiments** tab from any qualifying real action to test:
- **E01 Pre-Write Version Check (CAS)**: Change the assumed pre-write file SHA-256 and see where `VersionGuard` / `ToolGateway` stops the write.
- **E02 Write Grant Removal**: Remove write authorization in memory and see the real `AgentAssemblyPlanner` / `ToolFunnelProjector` pruning diff without altering your account or disk.

![Local Counterfactual Experiment (Dry-Run)](docs/images/readme/v2-en-04-experiment.png)

### 4. Nine-Mechanism Index & Honest Evidence States
Browse all **9 Agent Harness mechanisms** (`Planning & Scheduling`, `Role Assembly & Grant Funnel`, `Handoff & Injection`, `Model Loop & Block Provenance`, `Tool Gateway & Pre-write Guard`, `Context Budget & Prefix Stability`, `Memory & Hybrid Retrieval`, `Budgets & Stop Protection`, `Read-only Subagents & Extensions`). Unobserved mechanisms stay honestly marked `NOT_TRIGGERED` or `DISABLED` — never fabricated.

![Nine-Mechanism Index](docs/images/readme/v2-en-05-mechanisms.png)

### 5. Dual-Theme Apple Liquid Glass (Porcelain Light × Obsidian Dark)
Full light and dark theme parity with solid high-contrast surfaces for code, JSON, and diffs, plus strict 1:1 English/Chinese i18n and responsive mobile (`390px`) & keyboard support.

![Obsidian Dark Causal Step Reader](docs/images/readme/v2-en-06-dark-reader.png)

---

## Cost, Privacy & Compatibility Boundaries

- **Cost Control**: Reading completed runs, searching payloads, browsing the mechanism index, and running Dry-Run experiments perform **0 model calls, 0 disk writes, and 0 DB mutations** (verified by an 8-channel read-only side-effect probe). Real runs respect configured round, tool, token, cost, and time limits.
- **Privacy & Scope**: Lesson sandboxes are isolated local Git repositories with no remotes and default-disabled personal memory, runtime RAG, and external tools. Reading positions live strictly in page-session memory and clear on refresh or account switch. Cross-account access returns `404`.
- **1.x Compatibility & Sample Retirement**: InsideAgent 2.0 retires the 1.x offline 0-Key recorded sample catalog (`samples/` is no longer packaged; authenticated requests to `/api/samples/**` return HTTP `410 Gone`; legacy `#/runs/sample_*` links display a safe retirement notice). All personal 1.x real runs and the 1.x **Engineering View / Studio / Agents / Workspaces / Eval Lab** remain accessible.

---

## Architecture & Documentation

<details>
<summary><strong>Click to expand: Layered Architecture, Quality Gates & Documentation Index</strong></summary>

### Tech Stack & Core Packages
- **Frontend**: React 19, TypeScript, Vite 6, MUI, CodeMirror 6, `@xyflow/react`, Apache ECharts, Vitest
- **Backend**: Java 21, Spring Boot 3.5, Spring Data JPA, Flyway (**H2 `V1–V28`** / **PostgreSQL 16 + `pgvector` `V1–V18`**), AgentScope Java 2.0, ArchUnit (8 architecture rules)
- **Key backend modules**: `dev.workbench.lesson` (sandbox templates, idempotent launch & `builtin-demo-harness`), `dev.workbench.store.EvidenceLedgerService` (UTF-8 chunked evidence ledger, provenance links & conflict revocation), `dev.workbench.delivery.reader` (modular S01–S09 teaching contrast engine, semantic preview reader, mechanism catalog, zero-side-effect experiment engine, SSE & optimistic-lock command API), `dev.workbench.sample` (HTTP 410 compatibility controller)

### Run Local Quality Gates
```bash
# Backend full suite
mvn clean test

# Frontend 5 quality gates
cd frontend/user-workbench
npm run format:check && npm run lint && npm run typecheck && npm test && npm run build
```

### Documentation Hub
- **[InsideAgent 2.2 Handover & Verification Matrix](docs/交接/InsideAgent_2.2/README.md)** · **[2.2 Detailed Design](docs/详细设计/InsideAgent_2.2/README.md)**
- [2.1 overview](docs/概要设计/InsideAgent_2.1_教学投影概要设计.md) · [Implementation details](docs/详细设计/InsideAgent_2.1_教学投影详细设计.md)
- **[Documentation Center (Chinese)](docs/README.md)**
- **[InsideAgent 2.0 Final Delivery Report](docs/交接/InsideAgent_2.0/InsideAgent_2.0_最终工程交付报告.md)**
- **[InsideAgent 2.0 Acceptance Matrix (A01–A16 / I01–I10)](docs/交接/InsideAgent_2.0/InsideAgent_2.0_最终验收对账表.md)**
- **[Known Limitations & Roadmap](docs/交接/InsideAgent_2.0/InsideAgent_2.0_已知限制与后续建议.md)**
- **[Human Learner Trial & Scoring Protocol](docs/交接/InsideAgent_2.0/InsideAgent_2.0_真人教学试用与评分表.md)**
- **[InsideAgent 2.0 PRD](docs/产品文档/InsideAgent_2.0_Harness交互式实验室_PRD.md)** · **[PostgreSQL 16 + pgvector Guide](docs/开发记录/PGVector切换与部署指南.md)**

</details>

---

## License

Released under the [MIT License](./LICENSE).
