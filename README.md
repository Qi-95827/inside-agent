<div align="center">

# InsideAgent

### The Transparent AI Agent Workbench & Harness Lab — Open the Black Box of Modern Multi-Agent Systems

**English** | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/Tests-1%2C377%20Backend%20%7C%20961%20Frontend-success.svg)](#under-the-hood-engineering--architecture)
[![Java 21](https://img.shields.io/badge/Java-21-orange.svg)](https://openjdk.org/)
[![Spring Boot 3.5](https://img.shields.io/badge/Spring%20Boot-3.5-brightgreen.svg)](https://spring.io/projects/spring-boot)
[![React 19 + TS](https://img.shields.io/badge/React%2019-TypeScript-61dafb.svg)](https://react.dev/)
[![AgentScope](https://img.shields.io/badge/AgentScope-Java%202.0-blue.svg)](https://github.com/agentscope-ai/agentscope-java)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**Don't just run AI Agents in a black-box terminal — see inside every single layer.**  
Launch locally in **5 minutes** with **zero API keys required**: open verifiable **0-Key recorded engine samples** & the **6-stage kernel anatomy**, inspect raw LLM prompts, staged context compaction, **honest dual-bill KV cache**, **JIT progressive skills**, **8-gate + H1 declarative security hooks**, **depth-1 read-only subagent ledgers**, and build your own multi-agent workflows with **BYOK or local Ollama**.

<br />

![InsideAgent Multi-Agent DAG & Glass-Box Inspector](docs/images/readme/en-02-dag-flow.png)

</div>

---

## Who Is InsideAgent For?

- **AI Agent Learners & Builders**: Tired of hand-wavy architecture slides? Open **0-Key reproducible recorded samples** captured from the real engine (zero external calls, zero hidden mock runs) and walk through every prompt, security gate verdict, compaction stage, handoff envelope, and subagent ledger.
- **Java / Full-Stack Engineers Entering AI**: A clean, strictly layered **Spring Boot 3.5 + React 19 + AgentScope** codebase guarded by **8 ArchUnit rules** and **2,338 automated tests** (`1,377` backend + `961` frontend) showing how a transparent agent harness is engineered end-to-end.
- **Agent Harness Architects**: Inspect production-grade implementations of DAG scheduling with Tarjan SCC cycle & normalized write-set guards, 4-tier context compaction (`L0–L3`), Hybrid RAG (BM25 + `pgvector` + RRF with explicit per-task runtime authorization), **8-gate `ToolGateway` + declarative `H1` hooks**, Gate 5.5 two-phase approval with TOCTOU revalidation, Git worktree isolation, and multi-factor guarded A/B evaluation.

---

## Why InsideAgent? (How It Differs)

Most tools pick either **black-box autonomy** or **toy demos**. InsideAgent sits in the missing middle: **a runnable, zero-black-box starter & anatomy lab backed by a real local engineering workbench**.

| Category | Examples | What They Optimize For | Where InsideAgent Stands Out |
| :--- | :--- | :--- | :--- |
| **Black-Box Coding CLIs** | Claude Code, Codex CLI, Cursor | Maximum coding autonomy; prompts, compaction & security gates stay hidden | **100% Glass-Box**: 6-primitive microscope (`P1–P6`), floating glass inspector, honest dual-bill KV cache, and breakpoint pausing |
| **No-Code / Cloud SaaS** | Dify, Coze | Rapid cloud form/workflow assembly | **Local-First Code & Architecture**: isolated Git worktrees, loopback-only local Ollama & BYOK, zero cloud lock-in, live architecture anatomy |
| **Code-Only SDKs** | LangGraph, CrewAI | Python orchestration libraries without a built-in inspection UI | **0-Key Visual Lab + Studio**: reproducible recorded samples + 6-stage kernel anatomy + drag-and-drop Workflow Studio |
| **InsideAgent** | *This Repository* | **Understand modern Agent Harness internals in 5 minutes, then build & run safely** | Zero surprise API billing (strict BYOK/Ollama policy, explicit runtime RAG gate, hard token/cost ceilings) and full auditability |

---

## 5-Minute Zero-Key Quick Start

### Option A: One-Click Setup with Your AI Coding Agent (Recommended)

Paste this prompt into **Antigravity, Claude Code, Cursor, Codex, or Windsurf**:

```text
Please clone and start the open-source project https://github.com/Qi-95827/inside-agent locally:
1. Check prerequisites: Java 21, Maven 3.9+, Node.js 20+, and Git (Docker Desktop is optional, only needed for Simulated Bug container runs). Tell me if anything is missing.
2. Clone the repository into a clean local directory.
3. Build the frontend inside `frontend/user-workbench/` with `npm ci && npm run build`.
4. Return to the repository root (`pom.xml`) and start the backend with `mvn spring-boot:run`.
5. Wait until Tomcat is listening on `http://127.0.0.1:8088` and give me the link. Do NOT create or commit any real API keys.
```

### Option B: Run with Docker

```bash
git clone https://github.com/Qi-95827/inside-agent.git
cd inside-agent

docker build -t inside-agent .
docker run --rm -p 127.0.0.1:8088:8088 -v inside-agent-data:/app/data inside-agent
```

> Always bind `-p 127.0.0.1:8088:8088` so the workbench stays loopback-only (`LocalOriginFilter` also enforces strict `Host` and `Origin` checks).

### Option C: Local Source Setup

**Prerequisites**: Java 21 · Maven 3.9+ · Node.js 20+ · Git

```bash
cd frontend/user-workbench && npm ci && npm run build
cd ../..
mvn spring-boot:run
```

Open **http://127.0.0.1:8088** → create your local admin account → immediately explore the built-in **0-Key Reproducible Recorded Samples** (`sample_84f_bubble_sort` parallel DAG + subagent ledger, `sample_79b_hook_blocked` H1 security hook block, `sample_79b_path_blocked` path block) and the **6-Stage Kernel Anatomy** without spending a cent.

When you want real LLM runs, connect your own cloud provider (**BYOK**, encrypted with AES-256-GCM) or a local **Ollama** instance right from the home popover or **Settings → Models & API Keys**:
- Production defaults **disable implicit mock runs and legacy host keys** across all 8 backend model entry points.
- Opening the connection popover, switching tabs, or saving never triggers hidden outbound probes — connectivity is tested **only on explicit click**.
- Every BYOK connection can freeze its own reference price version (`user_connection:<id>`) alongside hard token/cost ceilings and explicit per-task runtime RAG authorization.

#### Optional V11 Kernel Switches (Off by Default, Opt-In)

```bash
# Enable Declarative Security Lifecycle Hooks (H1) and/or Depth-1 Read-Only Subagent
mvn spring-boot:run -Dspring-boot.run.arguments="--workbench.security.hooks.enabled=true --workbench.subagent.readonly.enabled=true"
```

---

## See Inside Every Layer of a Modern AI Agent

InsideAgent ships a **Light × Dark Liquid Glass** interface (`FloatingDock`, stage island bar, `>=760px` non-collapsing floating glass inspector) and a unified **6-Primitive Microscope (`P1–P6`)**:

### 1. 0-Key Cold Start, Reproducible Samples & Inline BYOK / Ollama Connect
Open verifiable, sanitized samples directly from cold start (0 DB writes, 0 outbound calls, full `provenance` metadata), or connect a cloud BYOK / local Ollama model in 30 seconds with explicit token/cost guardrails and runtime RAG authorization.

![InsideAgent Home & Cold Start](docs/images/readme/en-01-workbench-home.png)

### 2. Multi-Agent DAG, Breakpoints & Depth-1 Read-Only Subagent Pods
Watch execution unfold on an interactive React Flow canvas with live gate indicators, handoff pulses, red node breakpoints, and dashed **Depth-1 Read-Only Subagent** pods (hard-capped at `depth == 1`, zero write tools, sharing run/cost controls with idempotent single-ledger settlement reconciliation).

### 3. Structured Handoffs & 6-Primitive Microscope (`P1–P6`)
No blind text concatenation between agents. Every handoff is audited as a structured envelope (`DEPENDENCY_MATCH`, `ATTEMPT_IDENTITY`, `TOOL_EVIDENCE`, `ACCEPTED_RECEIPT`), and every object on stage (node, handoff edge, revision loop, tool call, model call, checkpoint, timeline span) drills cleanly into `P1–P6` and restores exact focus on `Esc`.

![Structured Handoff Envelope & PASS Verification](docs/images/readme/en-03-glassbox-handoff.png)

### 4. Raw LLM I/O, Honest Dual-Bill KV Cache & Staged Context Compaction
Inspect role-colored `SYSTEM / USER / ASSISTANT / TOOL` payloads, streaming reasoning chains, **staged `L0–L3` compaction** (`tokensAfterL1` vs `tokensAfterL2`), and **Honest Dual-Bill KV Cache**:
- **Bill A (Vendor Cache Billing)**: Only displays explicit provider-reported cache hits/misses/writes; unreported providers stay honestly `UNREPORTED` / `null` (never fabricated from SDK defaults or local estimates).
- **Bill B (Local Prefix Diagnostics)**: Deterministic 4-block prefix SHA-256 (system, frozen memory snapshot, tools, conversation) with hit ratio and exact break-block index.

![Honest Dual-Bill KV Cache & Model Call Inspector](docs/images/readme/en-04-glassbox-llm.png)

### 5. 8-Gate `ToolGateway`, Declarative `H1` Hooks, Gate 5.5 & JIT Skills
Every built-in, private, and MCP tool passes through the ordered security pipeline:
`01 Tool Grant → 02 Path Whitelist → H1 Declarative Security Hook → 03 Argument Schema → 04 Write Byte Limit → 05 CAS Version Guard → 06 Risk & Gate 5.5 Dynamic Approval → 07 Atomic Write Receipt → 08 Post-Write Disk Re-Read Verify`
- **Declarative `H1` Hooks** (`config/security-hooks.yaml`): zero-shell / zero-SpEL allowlisted matching primitives, load-time glob compilation (fail-closed), before/after workspace snapshot comparison on `HARD_DENY`, and atomic `ruleSetSha256` binding across approval and execution.
- **Gate 5.5 Two-Phase Approval**: synchronous side-effect-free edited-args precheck before state transition + execution-time TOCTOU revalidation.
- **JIT Progressive Skills (`read_skill_manual`)**: sends compact skill index cards on turn 1, loads full manuals on demand, and isolates user-supplied private playbooks inside prefix-escaped `<untrusted_skill_playbook>` boundaries.

![Agent Assembly & Tool Permission Funnel](docs/images/readme/en-05-glassbox-assembly.png)

### 6. Single-Agent 6-Stage Kernel Anatomy & Live Architecture X-Ray
Switch to **Architecture (`/architecture`)** to step through the **6-Stage Kernel Anatomy** (`01 Admission → 02 Memory & RAG → 03 Context Relief → 04 Model & Cache → 05 Action Interception → 06 Delivery & Evolution`) bound to your latest run or `sample_84f_bubble_sort`, or trace real backend call counts and latency in **Live X-Ray**.

![Single-Agent 6-Stage Kernel Anatomy](docs/images/readme/en-09-architecture-xray.png)

---

## Full Creator, Workspace & Evaluation Suite (M1–M4 All Shipped!)

- **Private Agent Workshop (`/agents`)**: Author immutable versioned Markdown **Skills**, read-only **Tools**, and **Private Agents** with live 4-layer permission-funnel previews.
- **Drag-and-Drop Multi-Agent Workflow Studio (`/studio`)**: Build multi-agent DAGs with pointer & scoped canvas keyboard linking, bounded reflection loops, and **3-Defense Plan Validation** (bounded single-shot JSON fence repair, iterative Tarjan SCC cycle detection including self-loops, and normalized parallel write-set disjointness).
- **Workspace Change Center (`/workspaces`)**: Isolated **Git worktrees** with distinct first-load failure vs. stale-snapshot refresh failure states, per-`(workspaceId, path)` race-safe CodeMirror 6 editing + 409 disk diff recovery, and single-request Hybrid RAG X-Ray (`W2`) with strict runtime embedding authorization.
- **Monitoring, Timeline & Attributable Eval Lab (`/monitoring`, `/runs`, `/evaluations`)**: Triage-first whole-window anomaly monitoring, 7-lane ECharts Gantt timeline, Checkpoint What-If forking, OTel/External Trace import/export, `⌘K` overlay focus stack, and **L3 4-Factor A/B Attribution Guard** (`CONFOUNDED_MULTI_FACTOR` warning + percentage-point `pp` deltas).

---

## Shipped Architecture & Milestones (M0 – M4 Complete)

All **9 Agent Harness Subsystems** and **V10–V11 Lightweight Kernel Primitives** have completed implementation, full automated gate verification, and independent static review:

| # | Core Harness Subsystem | Implemented Capabilities | Status |
|---|---|---|---|
| **01** | **Agent Assembly & JIT Skills** | 4-layer permission funnel, progressive `SkillCatalogIndex` + `read_skill_manual`, escaped `<untrusted_skill_playbook>` boundaries | **Shipped (M1–M4)** |
| **02** | **Model Calls & Dual-Bill KV Cache** | Strict BYOK/Ollama 8-entry policy, per-connection price freeze, honest Vendor Bill A + 4-block Prefix Diagnostics Bill B | **Shipped (M1–M4)** |
| **03** | **DAG Orchestration, 3-Defense Plan & Subagent** | Tarjan SCC cycle + normalized write-set guards, verified handoff envelopes, opt-in Depth-1 Read-Only Subagent with single-row idempotent settlement ledger | **Shipped (M2–M4)** |
| **04** | **Context Lifecycle & Staged Compaction** | `L0–L3` compaction with separate `tokensAfterL1` / `tokensAfterL2` accounting & isolated L1 artifact readback | **Shipped (M2)** |
| **05** | **Long-Term Memory & Authorized Hybrid RAG** | Frozen run memory in prefix block #2, per-task persisted `runtime_rag_enabled` outbound embedding gate, single-request BM25 + `pgvector` + RRF X-Ray | **Shipped (M3–M4)** |
| **06** | **8-Gate `ToolGateway` & Declarative `H1` Hooks** | Ordered `01–02 → H1 → 03–08` pipeline across built-in/private/MCP tools, atomic `RuleSnapshot` + v2 collision-free digest, Gate 5.5 two-phase approval & TOCTOU CAS verify | **Shipped (M2–M4)** |
| **07** | **Workspace Isolation & Delivery Center** | Git worktree sandboxing, race-safe CodeMirror 6 editor with 409 disk diff, pre-commit status recheck & human delivery stepper | **Shipped (M3)** |
| **08** | **Human-in-the-Loop & Time-Travel** | Floating approval sheet, node breakpoints, checkpoints, What-If forking with BYOK budget inheritance, global Action Inbox & `⌘K` focus stack | **Shipped (M1–M3)** |
| **09** | **Observability, Anatomy & Attributable Evals** | 6-stage kernel anatomy, whole-window anomaly triage, 7-lane ECharts timeline, OTel trace & L3 multi-factor A/B attribution guard | **Shipped (M2–M3)** |

```mermaid
flowchart LR
    M0["M0 · Design & Arch Freeze\nPRD v1.2 · IXD v1.3 · 28 Figma\nBaseline v1.3 · Arch Spec v1.4.1"]
    M1["M1 · Facade & Model Policy (0 DDL)\nLiquid Glass · RBAC · 8-Entry BYOK/Ollama\n0-Key Reproducible Samples"]
    M2["M2 · Glass-Box Microscope (0 DDL)\nFloating Inspector · P1–P6 Microscope\n8-Gate Pipeline · Gate 5.5 · L1/L2 Compaction"]
    M3["M3 · Unified Platform (H2 V22 / PG V12)\nRuntime RAG Gate · Workspace Center\n6-Stage Anatomy · L3 Attribution · ⌘K Stack"]
    M4["M4 · V11 Kernel Primitives (H2 V23 / PG V13)\nDual-Bill KV Cache · JIT Skills · 3-Defense Plan\nDeclarative H1 Hooks · Depth-1 Read-Only Subagent"]

    M0 --> M1 --> M2 --> M3 --> M4
```

---

## Under the Hood: Engineering & Architecture

<details>
<summary><strong>Click to expand: Layered architecture, 8 ArchUnit rules, test baseline (1,377 Backend + 961 Frontend) & docs index</strong></summary>

### Verified Quality Baseline (Enforced by Local Full Gates & CI)
- **Backend (`mvn clean test`)**: **1,377 tests / 0 failures / 0 errors** (19 environment-gated skips) + **8 ArchUnit architecture guard rules** (`ArchitectureGuardTest`: cycle-free top-level packages, pure `domain`/`framework`, AgentScope SDK isolation, zero `@Lob`, controller zero-JPA boundary, unified outbound HTTP, zero in-degree `studio`) + **13/13** recorded-sample reproducibility & consistency checks.
- **Frontend (`format:check && lint && typecheck && test && build`)**: **132 test files / 961 tests passing**, 0 ESLint errors, strict TypeScript contracts, **4,923** built modules, **0** static imports of heavy chunks (`charts`/`editor`/`markdown`/`evaluation`/`run-detail`) from landing bundles, and **2,830 : 2,830** strict 1:1 Chinese/English i18n keys.
- **Database Dual-Track**: Flyway **H2 `V1 ~ V23`** (default zero-setup local DB) + **PostgreSQL 16 + `pgvector` `V1 ~ V13`** (V23 and V13 verified byte-identical; live PostgreSQL migration verification is gated by `WORKBENCH_PG_TEST`).

```bash
# Run full local verification
mvn clean test

cd frontend/user-workbench
npm run format:check && npm run lint && npm run typecheck && npm test -- --run --maxWorkers=2 && npm run build
```

### Package Layout
```text
frontend/user-workbench/   React 19 · TypeScript · Vite 6 · MUI · @xyflow/react · ECharts · CodeMirror 6
backend/src/main/java/
  dev.workbench.domain          Pure domain enums & value objects (zero web/JPA deps)
  dev.workbench.framework       Pure contracts, ToolGateway (8 gates + H1 slot), PromptPrefixAnalyzer, SkillManual, JsonLeafMasker, OutboundUrlGuard
  dev.workbench.infrastructure  AgentScope Java 2.0.4, ControlledModel (dual-bill cache), BYOK/Ollama/Embedding adapters, hardened MCP & pgvector
  dev.workbench.orchestration   64-stripe RunLockRegistry, WorkflowScheduler DAG, breakpoints, iterations & ReadOnlySubagentRunner
  dev.workbench.planning        Idea structuring, 3-defense plan candidate validation (Tarjan SCC + writeset) & What-If forking
  dev.workbench.tool            DeclarativeSecurityHookEngine (H1) & ToolApprovalService (Gate 5.5 two-phase approval)
  dev.workbench.sample          0-Key reproducible recorded sample catalog & read-only API
  dev.workbench.control         L0–L3 staged context compaction & isolated L1 artifact readback
  dev.workbench.memory          Layered long-term memory & runtime-authorized Hybrid RAG (BM25 + pgvector + RRF)
  dev.workbench.privateagent    Versioned private Skills, read-only Tools & Private Agents
  dev.workbench.studio          Isolated visual multi-agent Workflow Studio (in-degree 0)
  dev.workbench.inbox           Cross-run pending approvals, supplements & Git delivery Action Inbox
  dev.workbench.observability   SSE streaming, whole-window anomaly monitoring, 5-step diagnostics & Prometheus metrics
  dev.workbench.timeline        7-lane Gantt, Checkpoint/What-If fork, Live X-Ray, OTel/External Trace & L3 Attributable Eval Lab
backend/src/main/resources/
  config/security-hooks.yaml    Default declarative H1 security hook rules (zero shell / zero SpEL)
  samples/                      Reproducible sanitized 0-Key engine samples (sample_84f & sample_79b)
  prompts/ & prompts/en/        Mirrored bilingual externalized Agent / Skill / Planning prompts
  db/migration/                 Flyway H2 migrations (V1 ~ V23)
  db/migration-pg/              Flyway PostgreSQL 16 + pgvector migrations (V1 ~ V13)
```

### Documentation Hub
- **[InsideAgent PRD v1.2](docs/产品文档/InsideAgent_全透明工作台与Harness平台_PRD.md)** · **[Interaction & Visual Design Spec v1.3](docs/产品文档/InsideAgent_交互与视觉设计文档.md)** · **[Figma Review Index v2.3](docs/产品文档/InsideAgent_Figma设计审校与交付记录.md)**
- **[Codebase Baseline & Gap Report v1.3](docs/架构设计/InsideAgent_现状代码基线与缺口调研报告.md)** · **[M1–M4 Technical Architecture & LLD v1.4.1](docs/架构设计/InsideAgent_技术架构与详细设计文档_M1-M4.md)**
- **[Full Documentation Index (Chinese)](docs/README.md)** · **[Product Requirements & Architecture Overview](docs/项目总览_产品需求与技术架构.md)**
- **[Production Agent Security Boundaries & Compatibility Guide](docs/架构设计/生产级Agent安全边界与兼容性设计指南.md)**
- **[PostgreSQL 16 + pgvector Deployment Guide](docs/开发记录/PGVector切换与部署指南.md)** · **[External Agent Trace & OTel Guide](docs/交接/外部Agent_Trace接入指南_2026-11-26.md)**

</details>

---

## License

Released under the [MIT License](./LICENSE). If InsideAgent helped you demystify AI Agents or design your own harness, a **Star** goes a long way!
