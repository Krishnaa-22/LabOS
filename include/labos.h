#ifndef LABOS_H
#define LABOS_H

#include <stddef.h>

#define MAX_PROCESSES 128
#define MAX_COMPUTERS 32
#define MAX_LOGS 512
#define MAX_GANTT 1024
#define MAX_HISTORY 128
#define MAX_STR 96

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    P_WAITING, P_READY, P_RUNNING, P_BLOCKED, P_COMPLETED, P_FAILED, P_PREEMPTED, P_SUSPENDED
} ProcessState;

typedef enum {
    PC_ONLINE, PC_RUNNING, PC_IDLE, PC_OFFLINE, PC_MAINTENANCE, PC_FAILED
} ComputerStatus;

typedef enum {
    ALG_FCFS, ALG_SJF, ALG_SRTF, ALG_PRIORITY, ALG_RR, ALG_AGING, ALG_ADAPTIVE
} Algorithm;

typedef struct {
    int pid;
    int jobId;
    char student[MAX_STR];
    char task[MAX_STR];
    int arrival;
    int burst;
    int remaining;
    int basePriority;
    double dynamicPriority;
    ProcessState state;
    int cpuReq;
    int ramReq;
    int gpuRequired;
    char software[MAX_STR];
    int deadline;
    int ioReq;
    int waiting;
    int turnaround;
    int response;
    int start;
    int completion;
    int assignedComputer;
    int quantumUsed;
    int starvationRisk;
    char source[24];
    double measuredMs;
} Process;

typedef struct {
    int id;
    int cpuCapacity;
    int cpuUsed;
    int ramTotal;
    int ramUsed;
    int gpu;
    int network;
    int temperature;
    int currentPid;
    char software[256];
    ComputerStatus status;
} Computer;

typedef struct {
    int time;
    int computerId;
    int pid;
    int start;
    int end;
    char reason[32];
} GanttSlice;

typedef struct {
    int time;
    char type[24];
    char message[192];
} LogEntry;

typedef struct {
    double measuredMs;
    int suggestedBurst;
    unsigned long checksum;
    char type[32];
} BenchmarkResult;

typedef struct {
    int computerCount;
    int defaultQuantum;
    double agingFactor;
    int preemption;
    int agingEnabled;
    int resourceAware;
    Algorithm algorithm;
    int contextSwitchCostUs;
} LabConfig;

typedef struct {
    Process processes[MAX_PROCESSES];
    int processCount;
    Computer computers[MAX_COMPUTERS];
    int computerCount;
    LogEntry logs[MAX_LOGS];
    int logCount;
    GanttSlice gantt[MAX_GANTT];
    int ganttCount;
    Process history[MAX_HISTORY];
    int historyCount;
    LabConfig config;
    int tick;
    int nextPid;
    int contextSwitches;
    int preemptions;
    int dispatches;
    int idlePeriods;
    int deadlockInjected;
    int paused;
} LabState;

extern LabState g_lab;

void lab_init(void);
void lab_reset(void);
void lab_log(const char *type, const char *fmt, ...);
const char *state_name(ProcessState s);
const char *pc_status_name(ComputerStatus s);
const char *algorithm_name(Algorithm a);
Algorithm algorithm_from_string(const char *s);

Process *find_process(int pid);
Computer *find_computer(int id);
int create_process(const char *student, const char *task, int priority, int arrival, int burst,
                   int cpuReq, int ramReq, int gpuRequired, const char *software, int deadline, int ioReq);
int create_process_ex(const char *student, const char *task, int priority, int arrival, int burst,
                      int cpuReq, int ramReq, int gpuRequired, const char *software, int deadline, int ioReq,
                      const char *source, double measuredMs);
int process_action(int pid, const char *action);
void age_processes(void);
void rebuild_dynamic_priorities(void);
int heap_peek_pid(void);
int heap_remove_max(void);
void heap_order(int *out, int *count);

void scheduler_step(void);
void scheduler_run(int maxTicks);
void scheduler_reset_runtime(void);
int compatible_computer(Process *p);
void release_process_resources(Process *p);
void fail_computer(int id);
void recover_computer(int id);

void compute_metrics(double *avgWait, double *avgTurn, double *avgResp, double *throughput,
                     double *cpuUtil, double *fairness, int *starvation);

int bankers_check(char *sequence, size_t sequenceSize);
void inject_deadlock(void);
void clear_deadlock(void);
int load_scenario(const char *name);
int run_host_benchmark(const char *type, int scale, BenchmarkResult *result);
void json_whatif(char *buf, size_t size, int computerCount, int taskCount, int avgBurst, int gpuMachines, int failureRate, Algorithm algorithm);

void json_state(char *buf, size_t size);
void json_deadlock(char *buf, size_t size);

int save_state(const char *path);
int load_state(const char *path);

#ifdef __cplusplus
}
#endif

#endif
