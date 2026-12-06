<div align="center">

# InsideAgent

### The Transparent AI Agent Starter — Open the Black Box of Modern Multi-Agent Systems

**English** | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/Tests-1%2C164%20Backend%20%7C%20801%20Frontend-success.svg)](#under-the-hood-engineering--architecture)
[![Java 21](https://img.shields.io/badge/Java-21-orange.svg)](https://openjdk.org/)
[![Spring Boot 3.5](https://img.shields.io/badge/Spring%20Boot-3.5-brightgreen.svg)](https://spring.io/projects/spring-boot)
[![React 19 + TS](https://img.shields.io/badge/React%2019-TypeScript-61dafb.svg)](https://react.dev/)
[![AgentScope](https://img.shields.io/badge/AgentScope-Java%202.0-blue.svg)](https://github.com/agentscope-ai/agentscope-java)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**Don't just run AI Agents in a black-box terminal — see inside every single layer.**  
Launch locally in **5 minutes** with **zero API keys required**: watch how a goal becomes a multi-agent DAG, pause execution with breakpoints, inspect raw LLM prompts & context compaction, trace structured handoffs & 6.5 security gates, and drag-and-drop your own multi-agent workflows.

<br />

![InsideAgent Multi-Agent DAG & Glass-Box Inspector](docs/images/readme/en-02-dag-flow.png)

</div>

---

## Who Is InsideAgent For?

- **AI Agent Beginners**: Tired of reading abstract diagrams? Run real multi-agent playbooks **without spending a cent on API keys** and inspect every prompt, tool call, handoff, and security check with your own eyes.
- **Java / Full-Stack Engineers Entering AI**: A clean, strictly layered **Spring Boot 3.5 + React 19 + AgentScope** codebase (guarded by **9 ArchUnit rules** and **1,965 automated tests**) showing how a real agent harness is engineered end-to-end.
- **Agent Harness Builders**: Study concrete implementations of DAG scheduling, 4-tier context compaction, Hybrid RAG (BM25 + `pgvector` + RRF), 6.5-gate `ToolGateway`, Git worktree sandboxing, and per-case attributable A/B evaluation.

---

## Why InsideAgent? (How It Differs)

Most tools pick either **black-box speed** or **toy demos**. InsideAgent sits in the missing middle: **a runnable, zero-black-box starter & anatomy lab backed by a real local engineering workbench**.

| Category | Examples | What They Optimize For | Where InsideAgent Stands Out |
| :--- | :--- | :--- | :--- |
| **Black-Box Coding CLIs** | Claude Code, Codex CLI, Cursor | Maximum coding autonomy; prompts, compaction & gates stay hidden | **100% Glass-Box**: every prompt, tool schema, compaction tier & gate verdict is inspectable and pausable |
| **No-Code / Cloud SaaS** | Dify, Coze | Rapid cloud form/workflow assembly | **Local-First Code & Architecture**: isolated Git worktrees, zero cloud lock-in, full source-code transparency |
| **Code-Only SDKs** | LangGraph, CrewAI | Python orchestration libraries without a built-in learning UI | **Zero-Key Visual Starter**: 3 built-in teaching playbooks + Live Architecture X-Ray + Drag-and-Drop Workflow Studio |
| **InsideAgent** | *This Repository* | **Understand every layer of modern AI Agents in 5 minutes, then build & run your own safely** | Zero-key learning, zero surprise API billing, and production-grade engineering depth |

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

Open **http://127.0.0.1:8088** → create your local admin account → click any of the **3 key-free teaching playbooks** immediately.  
When you want real LLM runs later, add your own key under **Settings → Models & API Keys (BYOK)** (encrypted with AES-256-GCM; drafting, planning, and execution models are strictly decoupled so opening a draft or plan preview **never triggers an unexpected paid call**).

---

## See Inside Every Layer of a Modern AI Agent

Even without an API key, follow one real task across **6 glass-box perspectives** to understand how modern multi-agent systems actually work:

### 1. Zero-Key Launchpad & 3 Interactive Teaching Playbooks
Pick from 6 task entries (General, Requirements, Design, Code, Test, Simulated Bug) or launch **3 built-in key-free playbooks** covering multi-agent handoffs, breakpoint debugging, and `ToolGateway` security blocks.

![InsideAgent Home & Key-Free Teaching Playbooks](docs/images/readme/en-01-workbench-home.png)

### 2. Multi-Agent DAG, Breakpoints & Live Canvas Telemetry
Watch execution unfold on an interactive React Flow DAG with **live security gate lights** and **handoff pulse animations**. Toggle a **red breakpoint** on any node to pause right before it starts and inspect upstream state — just like debugging code in an IDE. Switch effortlessly across **3 progressive disclosure modes** (*Simple Use → Process Inspect → Engineering Debug*) in Light or Dark theme.

### 3. Structured Handoffs & Transparent "Why PASS?" Verification
No blind text concatenation between agents. Every upstream-to-downstream handoff is packaged as a **structured envelope** audited against 4 explicit checks (`DEPENDENCY_MATCH`, `ATTEMPT_IDENTITY`, `TOOL_EVIDENCE`, `ACCEPTED_RECEIPT`) — expand **"How PASS is determined"** to see exactly why a check passed or skipped.

![Structured Handoff Envelope & PASS Verification](docs/images/readme/en-03-glassbox-handoff.png)

### 4. Raw LLM I/O, Tool Schemas, ReAct Swimlane & Context Compaction
Inspect the exact role-colored `SYSTEM / USER / ASSISTANT / TOOL` messages, injected tool JSON schemas, raw model replies, streaming reasoning chains, and **4-tier context compaction (`L0–L3`)** diffs — all JSON-leaf redacted before hitting disk.

![Raw LLM Prompt & Tool Call Inspector](docs/images/readme/en-04-glassbox-llm.png)

### 5. Agent Assembly Recipe & Tool Permission Funnel
See how every agent instance is assembled at runtime: role version, bound model, skills, memory sources, and the platform-enforced **Tool Permission Funnel** — green for granted tools, red locks showing **exactly which built-in or MCP tools were stripped and why**, backed at runtime by **6.5 `ToolGateway` security gates** + Gate 5.5 human approval.

![Agent Assembly & Tool Permission Funnel](docs/images/readme/en-05-glassbox-assembly.png)

### 6. Live Architecture X-Ray (Connect UI Behavior to Backend Modules)
Open **Architecture → Live X-Ray**, select any finished run, and watch the exact backend modules traversed light up with real call counts and latency — scrub step by step and jump straight back into the node's glass-box evidence.

![Live Architecture X-Ray](docs/images/readme/en-09-architecture-xray.png)

---

## Go From "Understanding Agents" to "Building Your Own" (Shipped!)

Beyond visual inspection, InsideAgent already ships the full **V7 + V9 creator & engineering suite**:

- **Private Agent Workshop (`/agents`)**: Author and publish immutable versions of Markdown **Skills**, read-only **Tools**, and **Private Agents** with upfront permission-funnel previews.
- **Drag-and-Drop Multi-Agent Workflow Studio (`/studio`)**: Wire built-in roles and private agents on a visual canvas (with pointer handles + keyboard edge controls, bounded reflection loops, and real-time cycle / write-conflict checks) — automatically inheriting handoff verification, 6.5 security gates, and cost guardrails.
- **Isolated Local Code Delivery (`/workspaces`)**: Every code run executes inside an isolated **Git worktree** with CodeMirror 6 diff inspection, human review approval, and local commit/push/merge controls.
- **Timeline, What-If Forking & Eval Lab (`/runs` & `/evaluations`)**: 7-lane Apache ECharts Gantt timeline, Checkpoint time-travel & What-If forking, 5-step automated fault triage, OTel/Glass-Box trace export, global cross-run Action Inbox, and a 6-axis **Eval Lab v2** with per-case attributable A/B compaction comparison.

---

## Roadmap: Modern Agent Harness 9-Subsystem Lab (V10 – V11)

Our north star is **not** to become a bloated cloud IDE — it is to become **the clearest, lightest, zero-black-box starter lab for modern Agent Harness engineering**.

| # | Core Harness Subsystem | What Learners Master | Status |
|---|---|---|---|
| **01** | **Agent Assembly & Skills** | Who runs, which tools are stripped, and how skills load | Shipped · **V11**: On-demand progressive `SKILL.md` loading + assembly timing |
| **02** | **Model Calls & Prompt Caching** | Exact LLM payload, prefix stability & cache billing | Shipped · **V11**: Prefix stability diff + honest provider cache-token tracking |
| **03** | **DAG Orchestration & Handoffs** | Multi-agent routing, loop guards & verified handoffs | Shipped · **V10**: Direct subsystem deep-dive · **V11 (opt)**: Minimal read-only Subagent |
| **04** | **Context Lifecycle & Compaction** | How `L0–L3` compaction trims windows without losing evidence | Shipped · **V10 Spotlight #1**: Standalone 2-minute **Context Compaction Microscope** + window slider |
| **05** | **Long-Term Memory & Hybrid RAG** | Frozen run memory vs. live BM25 + vector + RRF retrieval | Shipped · **V10 Spotlight #2**: Standalone **Memory & RAG Inspector** + zero-key Top-K slider |
| **06** | **Tool Security Gateway & Sandbox** | 4-way permission intersection, 6.5 gates & offline Docker sandbox | Shipped · **V10**: Real deny-case walkthrough · **V11 (opt)**: Declarative safety hooks |
| **07** | **Workspace Isolation & Delivery** | Git worktree isolation, CodeMirror diff & human approval | Shipped |
| **08** | **Human-in-the-Loop & Time-Travel** | Approvals, breakpoints, checkpoints, What-If forking & Global Inbox | Shipped |
| **09** | **Observability, Triage & Eval Lab** | 7-lane Gantt, 5-step diagnostics, Live X-Ray & attributable A/B evals | Shipped |

```mermaid
flowchart LR
    NOW["Shipped (V0–V9)\nGlass-Box Runtime + Private Agent Studio\n+ 3-Tier UX / Dual Theme / ECharts / Cost Guards"]
    V10["Next · V10 (Pure Frontend · Zero DB Migration)\n9-Subsystem Interactive Showcase\nContext Compaction Microscope & Memory/RAG Lab\nTwo-Way Jump Between Live Runs & Principles"]
    V11["Following · V11 (Lightweight Harness Primitives)\nPrefix Cache Observability + Progressive Skills\n+ Bounded JSON Fence Repair (+ Opt Hooks/Subagent)"]

    NOW --> V10 --> V11
```

---

## Under the Hood: Engineering & Architecture

<details>
<summary><strong>Click to expand: Layered architecture, 9 ArchUnit rules, test baseline (1,164 Backend + 801 Frontend) & docs index</strong></summary>

### Verified Quality Baseline (Enforced by GitHub Actions CI)
- **Backend (`mvn test`)**: **1,164 tests / 0 failures / 0 errors** (19 environment-gated skips) + **9 ArchUnit architecture guard rules** (`ArchitectureGuardTest`: cycle-free top-level packages, pure `domain`/`framework`, SDK isolation, zero `@Lob`, controller zero-JPA boundary, unified outbound HTTP).
- **Frontend (`npm run format:check && lint && typecheck && test && build`)**: **109 test files / 801 tests passing**, 0 ESLint errors/warnings, strict TypeScript contracts, **2,527 : 2,527** strict 1:1 Chinese/English i18n keys.
- **Database Dual-Track**: Flyway **H2 `V1 ~ V21`** (default zero-setup local DB) + **PostgreSQL 16 + `pgvector` `V1 ~ V11`**.

```bash
# Run full local verification
mvn test

cd frontend/user-workbench
npm run format:check && npm run lint && npm run typecheck && npm test && npm run build
```

### Package Layout
```text
frontend/user-workbench/   React 19 · TypeScript · Vite 6 · MUI · @xyflow/react · ECharts · CodeMirror 6
backend/src/main/java/
  dev.workbench.domain          Pure domain enums & value objects (zero web/JPA deps)
  dev.workbench.framework       Pure contracts, ToolGateway (6.5 gates), JsonLeafMasker, OutboundUrlGuard
  dev.workbench.infrastructure  AgentScope Java 2.0.4, BYOK/Embedding adapters, hardened MCP & pgvector
  dev.workbench.orchestration   64-stripe RunLockRegistry, unified WorkflowScheduler DAG, breakpoints & iterations
  dev.workbench.planning        Idea structuring, zero-cost local planning, candidate DAG validation & forking
  dev.workbench.control         4-tier context compaction & isolated L1 artifact readback
  dev.workbench.memory          Layered long-term memory & workspace Hybrid RAG (BM25 + pgvector + RRF)
  dev.workbench.privateagent    Versioned private Skills, read-only Tools, Agents & Workflow Studio blueprints
  dev.workbench.inbox           Cross-run pending approvals, supplements & Git delivery Action Inbox
  dev.workbench.observability   SSE streaming, monitoring dashboard, 5-step diagnostics & Prometheus metrics
  dev.workbench.timeline        7-lane Gantt, Checkpoint/What-If fork, Live X-Ray, OTel/External Trace & Eval Flywheel
backend/src/main/resources/
  prompts/ & prompts/en/        Mirrored bilingual externalized Agent / Skill / Planning prompts
  db/migration/                 Flyway H2 migrations (V1 ~ V21)
  db/migration-pg/              Flyway PostgreSQL 16 + pgvector migrations (V1 ~ V11)
```

### Documentation Hub
- **[Full Documentation Index (Chinese)](docs/README.md)** · **[Product Requirements & Architecture Overview](docs/项目总览_产品需求与技术架构.md)**
- **[Production Agent Security Boundaries & Compatibility Guide](docs/架构设计/生产级Agent安全边界与兼容性设计指南.md)**
- **[PostgreSQL 16 + pgvector Deployment Guide](docs/开发记录/PGVector切换与部署指南.md)** · **[External Agent Trace & OTel Guide](docs/交接/外部Agent_Trace接入指南_2026-11-26.md)**

</details>

---

## License

Released under the [MIT License](./LICENSE). If InsideAgent helped you demystify AI Agents or design your own harness, a **Star** goes a long way!
