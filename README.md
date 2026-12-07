# LABOS — College Lab Computer Task Scheduler

LABOS is a DSA + Operating Systems mini-project built around a **C11 scheduling engine** with a browser-based control console.

The web interface is only the visualization/control layer. Process state, queue ordering, scheduling, resource matching, metrics, failure handling, deadlock checks, scenarios, and benchmark timing are handled by the C backend.

## What makes this build stronger

### 1. Hybrid data instead of only dummy data
LABOS now separates workload provenance into three clear sources:

- **DEMO / SCENARIO** — controlled, reproducible simulated workloads.
- **MANUAL** — tasks entered by the user during the demo.
- **MEASURED** — tasks whose burst estimate comes from a real C host benchmark executed on the current computer.

The lab computers themselves are still simulated. Scheduling decisions and metrics are computed dynamically by the C engine.

### 2. Real host benchmark
Task Submission includes a safe built-in benchmark lab. The C backend can run:

- CPU arithmetic workload
- integer sort workload
- memory-copy workload

It measures actual host CPU time using the C runtime clock and converts that measurement into a suggested simulator burst value. It **does not execute arbitrary uploaded code**.

### 3. Controlled workload scenarios
The C backend can replace the current workload with purpose-built demonstrations:

- BALANCED
- STARVATION
- GPU BOTTLENECK
- DEADLINE RUSH
- EMPTY

These make it easy to demonstrate a specific OS/DSA concept without relying on random data.

### 4. Real C What-If engine
The What-If screen no longer uses a frontend estimate. It clones the current C state, changes the requested lab conditions, runs the scheduler to completion, captures metrics, and restores the live state.

## Core concepts implemented in C

### Data Structures
- Queue-style ready/waiting process management
- Priority Queue
- Max Heap ordering
- Heap peek / remove-max / heapify behavior
- Priority aging
- Process structures

### Operating Systems
- FCFS
- SJF
- SRTF
- Priority Scheduling
- Round Robin
- Priority + Aging
- Adaptive Resource-Aware Scheduling
- Process states
- Preemption
- Context switching
- CPU/RAM/GPU/software compatibility
- Starvation detection
- Deadlock demonstration
- Banker's-style safe-sequence check
- Failure recovery
- Process rescheduling
- Gantt execution records
- Waiting / turnaround / response / throughput / CPU utilization metrics

## Run on Windows

Requirements: GCC through MinGW-w64 or MSYS2 GCC.

### One click
Double-click:

`START_LABOS.bat`

It compiles the C backend, opens the browser, and starts LABOS at:

`http://localhost:8787`

### Terminal

```bat
gcc -O2 -Wall -Wextra -std=c11 -Iinclude src\server.c src\labos.c src\json.c -o labos_server.exe -lws2_32 -lm
labos_server.exe
```

Then open `http://localhost:8787`.

There is **no separate frontend command**. The C backend also serves the HTML/CSS/JavaScript files.

## Linux / WSL

```bash
gcc -O2 -Wall -Wextra -std=c11 -Iinclude src/server.c src/labos.c src/json.c -o labos_server -lm
./labos_server
```

or:

```bash
./scripts/run_linux.sh
```

## Recommended viva demo

1. Open Overview and explain `HYBRID SIMULATION` provenance.
2. Open Task Submission.
3. Run a real C host benchmark and apply the measured burst to a new task.
4. Submit the process.
5. Open Ready Queue and show the process inside the Max Heap.
6. Use PEEK and AGING.
7. Open Scheduler Console and STEP through execution.
8. Show the Gantt chart and context-switch trace.
9. Load `STARVATION` and demonstrate Aging.
10. Load `GPU BOTTLENECK` and explain resource-aware scheduling.
11. Fail a machine and show the interrupted process returning to scheduling.
12. Run the Banker's/deadlock check.
13. Run Algorithm Comparison.
14. Run the C What-If simulator.

## Source tree

```text
LABOS_C_FULLSTACK/
├── START_LABOS.bat
├── BUILD_ONLY.bat
├── Makefile
├── README.md
├── DEMO_GUIDE.md
├── include/
│   └── labos.h
├── src/
│   ├── labos.c      # DSA + OS scheduling engine
│   ├── server.c     # C HTTP server / API
│   └── json.c       # JSON state + C What-If serialization
├── web/
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── data/
└── scripts/
    ├── run_windows.bat
    └── run_linux.sh
```

## Important presentation wording

Use this description:

> “The lab topology and initial workloads are simulated, but process scheduling, heap ordering, resource allocation, failure recovery, metrics and What-If results are calculated dynamically by our C engine. User-created tasks can also use real host benchmark timing.”

Do not claim that the eight lab computers are eight real physical machines unless you later connect actual LAN agents.

## V3 UX cleanup
The Overview is intentionally focused: system summary, current execution, ready queue, one CPU chart, recent events, and scheduler state. Detailed analytics remain in Performance Metrics, Resource Allocation, Scheduler Logs, and the other dedicated modules. Sidebar groups are collapsible to keep the control surface calm during demos.
