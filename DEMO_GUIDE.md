# LABOS — 5 Minute Demo Guide

## Demo 1 — Prove it is not a static UI
Open **Task Submission** and create a manual process.

Then go to **Ready Queue** and show that the PID appears in the heap and heap-array view.

Say:
> “The browser sends the process descriptor to the C backend. The backend creates the Process struct, calculates dynamic priority, and includes it in the ready heap ordering.”

## Demo 2 — Real measured data
In Task Submission → **REAL C HOST BENCHMARK**:

1. Select CPU, SORT, or MEMORY.
2. Choose a scale.
3. Press `RUN REAL C MEASUREMENT`.
4. Show the measured milliseconds.
5. Press `USE IN FORM`.
6. Submit the task.

Say:
> “The machine topology is simulated, but this burst estimate comes from a real C workload measured on this computer.”

## Demo 3 — Starvation + Aging
Load the **STARVATION** preset.

Open Ready Queue and point out the long-waiting low-priority process. Press `AGING PASS` and explain that waiting time contributes to dynamic priority.

## Demo 4 — Resource-aware scheduling
Load **GPU BOTTLENECK**.

Explain that GPU tasks can only execute on GPU-capable lab nodes. A high-priority task may still wait when a compatible machine is unavailable.

## Demo 5 — Failure recovery
Run the scheduler until a process is active. Open Fault Recovery and fail that computer.

Explain:
- running task is interrupted
- machine resources are released
- process returns to scheduling as PREEMPTED
- another compatible machine can later receive it

## Demo 6 — What-If
Open **What-If Simulator** and change computers, task count, burst, GPU nodes, failure rate, or scheduler algorithm.

The backend clones the current state and runs the experiment in C. The live workload is restored afterward.

## One-line innovation
> “LABOS combines dynamic priority with waiting-time aging, deadline urgency and real resource compatibility, so it decides both which task should run and which lab machine is suitable for it.”
