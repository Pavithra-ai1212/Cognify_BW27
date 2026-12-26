# RELIEFFLOW AI: Autonomous Crisis Resource Allocation Engine

**Sense → Analyze → Allocate → Approve → Dispatch.**

An AI-powered disaster response and resource allocation platform that helps emergency control rooms understand crisis situations, prioritize affected locations, optimize scarce resources, and coordinate relief operations — with human authority over critical decisions.

**Track:** AI & Intelligent Systems · **Demo Scenario:** Kerala Flood & Landslide Response · **Status:** Working Prototype (Local Development + Vercel Deployment Preparation)

---

## 1. Problem

During major disasters and emergencies:

- Information about affected areas, population, and resource requirements is difficult to organize.
- Demand for essential supplies such as food, water, medicine, and rescue resources can exceed available stock.
- Emergency teams struggle to prioritize multiple affected locations.
- Road conditions and transportation constraints can make resource distribution difficult.
- Manual allocation can lead to resource shortages, inefficient distribution, and a lack of transparency.
- Decision-makers need a clear understanding of why a particular location receives priority.

**Target Users:**
- District emergency control-room operators
- Disaster management authorities
- Relief coordinators
- Emergency response teams
- Resource and logistics managers

## 2. Solution

ReliefFlow AI provides a centralized disaster-response command platform with AI-assisted intelligence and deterministic resource allocation.

| Engine | Question it answers | Implementation |
|---|---|---|
| Crisis Intelligence | What is happening, and what action is recommended? | Gemini-powered emergency analysis, severity classification, urgency factors, recommended actions, and 72-hour demand estimates. |
| Resource Allocation | Who should receive available resources first? | Deterministic two-pass allocation engine with priority scoring, stock constraints, and resource conservation checks. |
| Inventory & Dispatch | What resources are available, and what has been distributed? | Inventory tracking, minimum-reserve monitoring, dispatch confirmation, and dispatch history. |
| Operations Geography | Where are emergencies, relief hubs, and affected locations? | Google Maps Platform and OpenStreetMap with location markers, routes, and geographic inspection. |
| Scenario Simulation | What happens if resources become unavailable? | What-if simulations using resource reduction scenarios and allocation comparisons. |

**Core Design Principle:** AI assists decision-making, but does not independently authorize emergency resource distribution.

Gemini generates recommendations and demand estimates. The deterministic allocation engine performs the actual allocation calculations. Human operators review and approve dispatch operations.

## 3. Feature Status

### Implemented

- Centralized emergency response dashboard.
- Executive situation summary with demand coverage and affected population indicators.
- Reserve alert system showing current and projected inventory shortages.
- Emergency creation and management.
- Gemini-powered emergency severity analysis and classification.
- AI-generated urgency factors and recommended response actions.
- AI-suggested 72-hour resource requirements.
- Human-controlled approval and application of AI suggestions.
- Emergency filtering, sorting, and detailed incident inspection.
- Inventory management for essential relief resources.
- Minimum-reserve tracking and visual stock indicators.
- Dispatch confirmation workflow with resource deduction preview.
- Dispatch history with search, filtering, and CSV export.
- Deterministic two-pass resource allocation engine.
- Priority-based emergency resource distribution.
- Stock conservation verification and allocation explanations.
- Allocation plan filtering, sorting, and expandable zone details.
- Printable Allocation Brief with resource totals and sign-off section.
- Interactive Google Maps and OpenStreetMap views.
- Emergency, facility, and relief hub geographic visualization.
- Map markers, location inspection, and route-related functionality.
- 3D Regional Relief Twin with a 2D fallback.
- Interactive scenario presets and resource-reduction simulations.
- Simulation comparison charts and CSV export.
- Responsive command-center interface with glass-style panels, animated interactions, and floating navigation.
- Accessible UI components, toast notifications, modal dialogs, and empty states.

### Planned / Future Work

- Firebase Authentication and Firestore integration.
- Proper multi-user access with Responder, Coordinator, and Admin roles.
- Persistent cloud-based emergency, inventory, and dispatch records.
- Real-time synchronization across multiple operators.
- Secure deployment and production Firestore security rules.
- Live disaster alert and weather data integration.
- Offline-first Progressive Web App capabilities.
- Advanced multi-period resource optimization.
- Integration with real emergency response organizations and field devices.

## 4. Architecture

```mermaid
flowchart TB
    A[Emergency Reports & Operational Data]
    B[Gemini AI Intelligence]
    C[Emergency Severity & Demand Analysis]
    D[Deterministic Allocation Engine]
    E[Inventory & Resource Constraints]
    F[Allocation Plan & Safety Checks]
    G{Human Approval}
    H[Dispatch & Inventory Updates]
    I[Operations Dashboard]
    J[Google Maps / OpenStreetMap]
    K[What-If Simulation]

    A --> B --> C --> D
    E --> D
    D --> F --> G
    G -->|Approved| H
    G -->|Review / Reject| I
    C --> I
    F --> I
    H --> I
    J --> I
    K --> D
```

### System Workflow

1. **Sense:** Collect emergency information and affected-location details.
2. **Analyze:** Gemini evaluates emergency severity, urgency, and resource requirements.
3. **Allocate:** The deterministic engine calculates resource distribution based on priorities and available stock.
4. **Verify:** Resource constraints and stock conservation are checked.
5. **Approve:** A human operator reviews and confirms the proposed dispatch.
6. **Act:** Approved dispatches update inventory and dispatch records.
7. **Re-plan:** Operators can run new allocation plans or simulations when conditions change.

### Autonomy Levels

| Action | Autonomy |
|---|---|
| Emergency classification | AI-assisted |
| Severity and demand recommendations | AI-assisted |
| Resource allocation calculations | Deterministic engine |
| Allocation safety checks | Automated |
| Dispatch approval | Human-controlled |
| Inventory deduction | Confirmed dispatch workflow |
| What-if simulation | Operator-controlled |

## 5. Resource Allocation Engine

The allocation engine is the core decision-making component of ReliefFlow AI.

It uses a deterministic two-pass allocation approach:

**Pass A — Initial Priority Allocation**

- Evaluates affected locations and their priority.
- Considers emergency severity and resource requirements.
- Allocates available resources while respecting stock constraints.

**Pass B — Remaining Resource Distribution**

- Distributes remaining available resources.
- Improves resource utilization across eligible locations.
- Maintains stock conservation.

### Allocation Safety Principles

- Resource distribution cannot exceed available inventory.
- Allocations are calculated using deterministic logic.
- Priority factors are visible to operators.
- Resource fulfillment is displayed for individual locations.
- Allocation explanations support decision transparency.
- Human approval is required before committing a dispatch.

**Engine Version:** RF-Det-1.0

The Gemini model does not directly calculate or execute resource distribution.

## 6. AI-Powered Emergency Intelligence

ReliefFlow AI integrates Google's Gemini API to assist emergency analysis.

### AI Capabilities

- Emergency severity classification.
- Hazard assessment.
- Identification of urgency factors.
- Recommended emergency response actions.
- Estimation of essential resource requirements for 72 hours.
- Comparison of existing approved demand with AI-suggested demand.
- Re-analysis when emergency information changes.

### Human-in-the-Loop Design

AI-generated suggestions remain advisory.

Operators can inspect the Gemini analysis, compare current approved values with suggested values, and manually decide whether to apply the recommendations.

This prevents an AI-generated estimate from automatically changing an approved emergency allocation.

## 7. Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript |
| Build Tool | Vite |
| Styling | Tailwind CSS v4, Custom CSS |
| UI Components | Custom reusable components, Lucide React |
| Data Visualization | Recharts |
| AI Integration | Google Gemini API |
| Backend | Node.js, Express, TypeScript |
| Allocation Engine | Custom deterministic TypeScript engine |
| Mapping | Google Maps Platform, OpenStreetMap |
| Mapping Libraries | Google Maps JavaScript API, Leaflet |
| 3D Visualization | Three.js |
| Local Persistence | Browser LocalStorage and in-memory API storage |
| Deployment Target | Vercel |
| Cloud Database (Planned) | Firebase Firestore |
| Authentication (Planned) | Firebase Authentication |

## 8. System Modules

| Module | Purpose |
|---|---|
| Overview | Displays the overall disaster situation, resource coverage, reserve alerts, and priority dispatch queue. |
| Emergencies | Manages emergency records and Gemini-powered triage recommendations. |
| Inventory | Tracks available resources, reserve levels, dispatches, and stock history. |
| Allocation | Generates and explains deterministic resource allocation plans. |
| Live Map | Displays emergency locations, relief hubs, facilities, and geographic information. |
| Simulation | Evaluates the effect of resource shortages on allocation outcomes. |

## 9. Project Structure

```text
ReliefFlow-AI/
│
├── server.ts
├── package.json
├── bun.lock
├── vite.config.ts
│
├── src/
│   ├── App.tsx
│   ├── index.css
│   │
│   ├── components/
│   │   ├── AppShell.tsx
│   │   ├── DashboardView.tsx
│   │   ├── EmergenciesView.tsx
│   │   ├── InventoryView.tsx
│   │   ├── AllocationView.tsx
│   │   ├── MapView.tsx
│   │   ├── GoogleMapsView.tsx
│   │   ├── SimulationView.tsx
│   │   │
│   │   ├── spatial/
│   │   │   ├── CorridorTwin3D.tsx
│   │   │   └── CorridorFallback2D.tsx
│   │   │
│   │   └── ui/
│   │       ├── GlassPanel.tsx
│   │       ├── ModalShell.tsx
│   │       ├── EmptyState.tsx
│   │       ├── ThresholdBar.tsx
│   │       └── ToastProvider.tsx
│   │
│   ├── engine/
│   │   └── allocator.ts
│   │
│   ├── lib/
│   │   └── firebase.ts
│   │
│   ├── services/
│   │   └── api.ts
│   │
│   ├── types.ts
│   └── utils/
│       └── storage.ts
│
├── firebase-applet-config.json
├── firebase-blueprint.json
├── DRAFT_firestore.rules
├── security_spec.md
└── firestore.test.json
```

*Note: This structure highlights the principal project files; additional configuration and supporting files may be present.*

## 10. Setup & Running

### Prerequisites

- Node.js
- npm
- Git
- Google Gemini API key
- Google Maps API key (optional when using the OpenStreetMap fallback)

### Installation

```bash
# Clone the repository
git clone https://github.com/Pavithra-ai1212/Cognify_BW27.git

# Open the project directory
cd Cognify_BW27

# Install dependencies
npm install
```

### Environment Variables

Create a `.env` file in the project root:

```env
GEMINI_API_KEY=your_gemini_api_key
VITE_GOOGLE_MAPS_API_KEY=your_google_maps_api_key
```

Use the actual environment variable names expected by the application. Never upload real API keys or `.env` files to GitHub.

### Run Locally

Use the development command configured in `package.json`:

```bash
npm run dev
```

Open the local development URL printed in the terminal.

### Production Build

```bash
npm run build
```

### TypeScript Verification

```bash
npx tsc --noEmit
```

## 11. Deployment

### Vercel Deployment

ReliefFlow AI is being prepared for Vercel deployment.

1. Push the project repository to GitHub.
2. Import the repository into Vercel.
3. Select the Vite framework preset.
4. Configure the correct build and output settings from the project configuration.
5. Add the required environment variables in Vercel Project Settings.
6. Deploy the project.
7. Verify the deployed application, maps, and Gemini integration.

**Important deployment considerations:**

- The Gemini API key must remain server-side and must never be exposed through a `VITE_` variable.
- The Google Maps browser key requires appropriate API restrictions and HTTP referrer restrictions.
- The current application has local-first persistence limitations.
- LocalStorage data is browser-specific, and the in-memory facilities API store is not durable across server restarts.
- Firebase cloud authentication and Firestore persistence are not yet fully integrated.

A successful frontend deployment alone does not mean the application has production-ready multi-user persistence.

## 12. Demo Scenario — Kerala Flood & Landslide Response

The prototype uses a seeded Kerala disaster-response scenario.

The demonstration includes:

- Multiple affected locations.
- Three relief hubs.
- Eight facilities.
- Nine affected locations.
- Emergency severity and resource requirements.
- Gemini-assisted emergency analysis.
- Inventory availability and minimum-reserve monitoring.
- Deterministic allocation planning.
- Resource fulfillment comparisons.
- Geographic inspection through the live map.
- Dispatch confirmation and inventory updates.
- What-if simulations for resource shortages.

### Suggested Demo Flow

1. Open the Overview dashboard and inspect the overall emergency situation.
2. Navigate to Emergencies and inspect an affected location.
3. Run Gemini analysis and review the suggested severity and 72-hour resource requirements.
4. Open Inventory and inspect available resources and minimum reserves.
5. Navigate to Allocation and generate the resource distribution plan.
6. Inspect the two-pass allocation process and stock conservation checks.
7. Review the plan before confirming a dispatch.
8. Open Live Map to explore relief hubs, facilities, and emergency locations.
9. Switch between Google Maps and OpenStreetMap.
10. Open Simulation and reduce available resources to understand how shortages affect distribution.

## 13. Safety, Security & Ethics

- **Human-in-the-loop:** Critical dispatch decisions require human approval.
- **AI transparency:** Gemini recommendations are displayed separately from approved emergency requirements.
- **Deterministic allocation:** Actual resource distribution is calculated by a dedicated allocation engine.
- **Stock protection:** Allocation calculations respect available resource constraints.
- **Auditability:** Dispatch records and allocation explanations support operational review.
- **API security:** Secret API keys must remain on the server and should never be committed to public repositories.
- **Responsible use:** The system is intended to support emergency decision-makers, not replace trained disaster-response authorities.

**Prototype Disclaimer:** ReliefFlow AI is an academic and hackathon decision-support prototype. Its allocation logic and workflows are intended for demonstration and simulation, not as certified software for real-world emergency response.

---

## 14. Project Vision

ReliefFlow AI aims to make disaster response more organized, transparent, and intelligent by combining AI-assisted emergency analysis, deterministic resource optimization, interactive geographic visualization, and human-controlled dispatch workflows.

**Our goal: Help decision-makers make better resource allocation decisions when every resource matters.**

**Built for smarter, faster, and more accountable disaster response.**
