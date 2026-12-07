#include "labos.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <math.h>
#include <ctype.h>
#include <time.h>

LabState g_lab;

static void safe_copy(char *dst, const char *src, size_t n) {
    if (!src) src = "";
    snprintf(dst, n, "%s", src);
}

const char *state_name(ProcessState s) {
    static const char *n[] = {"WAITING","READY","RUNNING","BLOCKED","COMPLETED","FAILED","PREEMPTED","SUSPENDED"};
    return (s >= 0 && s <= P_SUSPENDED) ? n[s] : "UNKNOWN";
}

const char *pc_status_name(ComputerStatus s) {
    static const char *n[] = {"ONLINE","RUNNING","IDLE","OFFLINE","MAINTENANCE","FAILED"};
    return (s >= 0 && s <= PC_FAILED) ? n[s] : "UNKNOWN";
}

const char *algorithm_name(Algorithm a) {
    static const char *n[] = {"FCFS","SJF","SRTF","PRIORITY","ROUND ROBIN","PRIORITY + AGING","ADAPTIVE"};
    return (a >= 0 && a <= ALG_ADAPTIVE) ? n[a] : "FCFS";
}

static int eqi(const char *a, const char *b) {
    while (*a && *b) { if (toupper((unsigned char)*a++) != toupper((unsigned char)*b++)) return 0; }
    return *a == 0 && *b == 0;
}

Algorithm algorithm_from_string(const char *s) {
    if (!s) return ALG_FCFS;
    if (eqi(s,"SJF")) return ALG_SJF;
    if (eqi(s,"SRTF")) return ALG_SRTF;
    if (eqi(s,"PRIORITY")) return ALG_PRIORITY;
    if (eqi(s,"ROUND ROBIN") || eqi(s,"RR")) return ALG_RR;
    if (eqi(s,"PRIORITY + AGING") || eqi(s,"AGING")) return ALG_AGING;
    if (eqi(s,"ADAPTIVE")) return ALG_ADAPTIVE;
    return ALG_FCFS;
}

void lab_log(const char *type, const char *fmt, ...) {
    if (g_lab.logCount >= MAX_LOGS) {
        memmove(&g_lab.logs[0], &g_lab.logs[1], sizeof(LogEntry) * (MAX_LOGS - 1));
        g_lab.logCount = MAX_LOGS - 1;
    }
    LogEntry *e = &g_lab.logs[g_lab.logCount++];
    e->time = g_lab.tick;
    safe_copy(e->type, type, sizeof(e->type));
    va_list ap; va_start(ap, fmt); vsnprintf(e->message, sizeof(e->message), fmt, ap); va_end(ap);
}

Process *find_process(int pid) {
    for (int i=0;i<g_lab.processCount;i++) if (g_lab.processes[i].pid == pid) return &g_lab.processes[i];
    return NULL;
}

Computer *find_computer(int id) {
    for (int i=0;i<g_lab.computerCount;i++) if (g_lab.computers[i].id == id) return &g_lab.computers[i];
    return NULL;
}

static double deadline_urgency(Process *p) {
    int left = p->deadline - g_lab.tick;
    if (left <= 0) return 6.0;
    if (left <= 5) return 5.0;
    if (left <= 10) return 3.0;
    if (left <= 20) return 1.0;
    return 0.0;
}

static double resource_urgency(Process *p) {
    double u = 0.0;
    if (p->gpuRequired) u += 1.5;
    if (p->ramReq >= 12) u += 1.0;
    if (p->cpuReq >= 70) u += 1.0;
    return u;
}

void rebuild_dynamic_priorities(void) {
    for (int i=0;i<g_lab.processCount;i++) {
        Process *p=&g_lab.processes[i];
        p->dynamicPriority = p->basePriority + p->waiting * g_lab.config.agingFactor + deadline_urgency(p) + resource_urgency(p);
        p->starvationRisk = (p->waiting >= 18 && (p->state==P_READY || p->state==P_WAITING));
    }
}

void age_processes(void) {
    for (int i=0;i<g_lab.processCount;i++) {
        Process *p=&g_lab.processes[i];
        if (p->state==P_READY || p->state==P_WAITING || p->state==P_PREEMPTED) p->waiting++;
    }
    rebuild_dynamic_priorities();
    lab_log("AGING", "Priority aging pass applied to waiting processes");
}

int create_process_ex(const char *student, const char *task, int priority, int arrival, int burst,
                      int cpuReq, int ramReq, int gpuRequired, const char *software, int deadline, int ioReq,
                      const char *source, double measuredMs) {
    if (g_lab.processCount >= MAX_PROCESSES) return -1;
    Process *p=&g_lab.processes[g_lab.processCount++];
    memset(p,0,sizeof(*p));
    p->pid = g_lab.nextPid++;
    p->jobId = 1000 + p->pid;
    safe_copy(p->student,student,sizeof(p->student)); safe_copy(p->task,task,sizeof(p->task));
    p->arrival=arrival; p->burst=burst<1?1:burst; p->remaining=p->burst; p->basePriority=priority;
    p->state=P_READY; p->cpuReq=cpuReq; p->ramReq=ramReq; p->gpuRequired=gpuRequired;
    safe_copy(p->software,software,sizeof(p->software)); p->deadline=deadline; p->ioReq=ioReq;
    p->start=-1; p->completion=-1; p->assignedComputer=-1; p->response=-1;
    safe_copy(p->source,source&&source[0]?source:"MANUAL",sizeof(p->source));
    p->measuredMs = measuredMs;
    rebuild_dynamic_priorities();
    lab_log("QUEUE","P%02d created [%s] by %s → READY QUEUE",p->pid,p->source,p->student);
    return p->pid;
}

int create_process(const char *student, const char *task, int priority, int arrival, int burst,
                   int cpuReq, int ramReq, int gpuRequired, const char *software, int deadline, int ioReq) {
    return create_process_ex(student,task,priority,arrival,burst,cpuReq,ramReq,gpuRequired,software,deadline,ioReq,"MANUAL",0.0);
}

void release_process_resources(Process *p) {
    if (!p || p->assignedComputer < 0) return;
    Computer *c=find_computer(p->assignedComputer);
    if (c) {
        c->cpuUsed=0; c->ramUsed=0; c->currentPid=-1;
        if (c->status != PC_FAILED && c->status != PC_OFFLINE && c->status != PC_MAINTENANCE) c->status=PC_IDLE;
    }
    p->assignedComputer=-1;
}

int process_action(int pid, const char *action) {
    Process *p=find_process(pid); if(!p) return 0;
    if (eqi(action,"SUSPEND")) { release_process_resources(p); p->state=P_SUSPENDED; }
    else if (eqi(action,"RESUME")) { if (p->state==P_SUSPENDED || p->state==P_BLOCKED) p->state=P_READY; }
    else if (eqi(action,"PREEMPT")) { if(p->state==P_RUNNING){release_process_resources(p);p->state=P_PREEMPTED;g_lab.preemptions++;} }
    else if (eqi(action,"KILL")) { release_process_resources(p); p->state=P_FAILED; p->completion=g_lab.tick; }
    else if (eqi(action,"REQUEUE")) { release_process_resources(p); if(p->state!=P_COMPLETED){p->state=P_READY;p->quantumUsed=0;} }
    else return 0;
    lab_log("STATE","P%02d → %s (%s)",p->pid,state_name(p->state),action);
    rebuild_dynamic_priorities(); return 1;
}

static int higher(Process *a, Process *b) {
    if (a->dynamicPriority != b->dynamicPriority) return a->dynamicPriority > b->dynamicPriority;
    return a->arrival < b->arrival;
}

void heap_order(int *out, int *count) {
    int n=0;
    for(int i=0;i<g_lab.processCount;i++) if(g_lab.processes[i].state==P_READY || g_lab.processes[i].state==P_PREEMPTED) out[n++]=i;
    for(int i=n/2-1;i>=0;i--){
        int root=i;
        for(;;){int l=root*2+1,r=l+1,b=root; if(l<n && higher(&g_lab.processes[out[l]],&g_lab.processes[out[b]]))b=l; if(r<n&&higher(&g_lab.processes[out[r]],&g_lab.processes[out[b]]))b=r; if(b==root)break; int t=out[root];out[root]=out[b];out[b]=t;root=b;}
    }
    *count=n;
}

int heap_peek_pid(void){ int h[MAX_PROCESSES],n=0; heap_order(h,&n); return n?g_lab.processes[h[0]].pid:-1; }
int heap_remove_max(void){ int pid=heap_peek_pid(); Process *p=find_process(pid); if(p){p->state=P_WAITING;lab_log("QUEUE","REMOVE MAX → P%02d moved to WAITING",pid);rebuild_dynamic_priorities();} return pid; }

static int software_ok(Computer *c, Process *p){ return strstr(c->software,p->software)!=NULL || strcmp(p->software,"None")==0; }
int compatible_computer(Process *p) {
    for(int i=0;i<g_lab.computerCount;i++){
        Computer *c=&g_lab.computers[i];
        if(i>=g_lab.config.computerCount) continue;
        if(!(c->status==PC_IDLE || c->status==PC_ONLINE)) continue;
        if(c->cpuCapacity < p->cpuReq || c->ramTotal < p->ramReq) continue;
        if(p->gpuRequired && !c->gpu) continue;
        if(!software_ok(c,p)) continue;
        return c->id;
    }
    return -1;
}

static double score(Process *p) {
    switch(g_lab.config.algorithm){
        case ALG_SJF: return -p->burst;
        case ALG_SRTF: return -p->remaining;
        case ALG_PRIORITY: return p->basePriority;
        case ALG_AGING: return p->dynamicPriority;
        case ALG_ADAPTIVE: return p->dynamicPriority + deadline_urgency(p)*1.5 + (compatible_computer(p)>0?3.0:-8.0);
        case ALG_FCFS: return -p->arrival;
        case ALG_RR: default: return -p->arrival + p->waiting*0.001;
    }
}

static Process *select_ready(void){
    Process *best=NULL; double bs=-1e9;
    for(int i=0;i<g_lab.processCount;i++){
        Process *p=&g_lab.processes[i]; if(!(p->state==P_READY || p->state==P_PREEMPTED)) continue;
        if(p->arrival>g_lab.tick) continue;
        if(g_lab.config.resourceAware && compatible_computer(p)<0){ p->state=P_WAITING; continue; }
        double s=score(p); if(!best || s>bs){best=p;bs=s;}
    }
    return best;
}

static void append_gantt(int pcId,int pid,const char *reason){
    if(g_lab.ganttCount>0){GanttSlice *last=&g_lab.gantt[g_lab.ganttCount-1]; if(last->computerId==pcId && last->pid==pid && last->end==g_lab.tick){last->end=g_lab.tick+1;return;}}
    if(g_lab.ganttCount>=MAX_GANTT) return;
    GanttSlice *s=&g_lab.gantt[g_lab.ganttCount++]; s->time=g_lab.tick;s->computerId=pcId;s->pid=pid;s->start=g_lab.tick;s->end=g_lab.tick+1;safe_copy(s->reason,reason,sizeof(s->reason));
}

static void dispatch(Process *p,int pcid){
    Computer *c=find_computer(pcid); if(!c)return;
    int old=c->currentPid;
    c->currentPid=p->pid;c->status=PC_RUNNING;c->cpuUsed=p->cpuReq;c->ramUsed=p->ramReq;
    p->assignedComputer=pcid;p->state=P_RUNNING;p->quantumUsed=0;
    if(p->start<0){p->start=g_lab.tick;p->response=g_lab.tick-p->arrival;}
    g_lab.dispatches++; if(old!=p->pid){g_lab.contextSwitches++;}
    lab_log("DISPATCH","P%02d → PC-%02d",p->pid,pcid); lab_log("CPU","Context switch on PC-%02d",pcid);
}

static void finish(Process *p){
    int completedOn = p->assignedComputer;
    p->state=P_COMPLETED;p->completion=g_lab.tick+1;p->turnaround=p->completion-p->arrival;
    release_process_resources(p);
    if(g_lab.historyCount<MAX_HISTORY) {
        g_lab.history[g_lab.historyCount]=*p;
        g_lab.history[g_lab.historyCount].assignedComputer=completedOn;
        g_lab.historyCount++;
    }
    lab_log("COMPLETE","P%02d finished at t=%d",p->pid,p->completion);
}

static void maybe_preempt_for_srtf_or_priority(void){
    if(!g_lab.config.preemption) return;
    if(!(g_lab.config.algorithm==ALG_SRTF || g_lab.config.algorithm==ALG_PRIORITY || g_lab.config.algorithm==ALG_AGING || g_lab.config.algorithm==ALG_ADAPTIVE)) return;
    Process *candidate=select_ready(); if(!candidate)return;
    for(int i=0;i<g_lab.processCount;i++){
        Process *r=&g_lab.processes[i]; if(r->state!=P_RUNNING) continue;
        int better=0;
        if(g_lab.config.algorithm==ALG_SRTF) better=candidate->remaining<r->remaining;
        else better=score(candidate)>score(r)+0.5;
        if(better){int pc=r->assignedComputer;release_process_resources(r);r->state=P_PREEMPTED;r->quantumUsed=0;g_lab.preemptions++;lab_log("SCHEDULER","P%02d preempted by P%02d",r->pid,candidate->pid);dispatch(candidate,pc);break;}
    }
}

void scheduler_step(void){
    if(g_lab.paused) return;
    lab_log("KERNEL","Scheduler tick %d (%s)",g_lab.tick,algorithm_name(g_lab.config.algorithm));
    if(g_lab.config.agingEnabled) age_processes();
    else { for(int i=0;i<g_lab.processCount;i++){Process *p=&g_lab.processes[i]; if(p->state==P_READY||p->state==P_WAITING||p->state==P_PREEMPTED)p->waiting++;} rebuild_dynamic_priorities(); }

    for(int i=0;i<g_lab.processCount;i++){
        Process *p=&g_lab.processes[i];
        if(p->state==P_WAITING && p->arrival<=g_lab.tick && (!g_lab.config.resourceAware || compatible_computer(p)>0)) p->state=P_READY;
    }

    maybe_preempt_for_srtf_or_priority();

    for(int i=0;i<g_lab.processCount;i++){
        Process *p=&g_lab.processes[i]; if(p->state!=P_RUNNING) continue;
        append_gantt(p->assignedComputer,p->pid,"RUN");
        p->remaining--; p->quantumUsed++;
        if(p->remaining<=0){finish(p);continue;}
        if(g_lab.config.algorithm==ALG_RR && p->quantumUsed>=g_lab.config.defaultQuantum){int oldpc=p->assignedComputer;release_process_resources(p);p->state=P_PREEMPTED;p->quantumUsed=0;g_lab.preemptions++;lab_log("SCHEDULER","P%02d quantum expired on PC-%02d",p->pid,oldpc);}
        else if(p->ioReq>=8 && ((g_lab.tick+p->pid)%17==0)){int oldpc=p->assignedComputer;release_process_resources(p);p->state=P_BLOCKED;lab_log("STATE","P%02d BLOCKED for I/O (PC-%02d released)",p->pid,oldpc);}
    }

    for(int i=0;i<g_lab.computerCount && i<g_lab.config.computerCount;i++){
        Computer *c=&g_lab.computers[i]; if(!(c->status==PC_IDLE || c->status==PC_ONLINE)) continue;
        Process *p=select_ready(); if(!p){append_gantt(c->id,-1,"IDLE");g_lab.idlePeriods++;continue;}
        int pc=compatible_computer(p); if(pc<0) break; dispatch(p,pc);
    }

    for(int i=0;i<g_lab.processCount;i++) if(g_lab.processes[i].state==P_BLOCKED && ((g_lab.tick+g_lab.processes[i].pid)%3==0)){g_lab.processes[i].state=P_READY;lab_log("STATE","P%02d I/O complete → READY",g_lab.processes[i].pid);}
    g_lab.tick++;
}

void scheduler_run(int maxTicks){ for(int i=0;i<maxTicks;i++){int active=0;for(int j=0;j<g_lab.processCount;j++)if(g_lab.processes[j].state==P_READY||g_lab.processes[j].state==P_RUNNING||g_lab.processes[j].state==P_PREEMPTED||g_lab.processes[j].state==P_WAITING||g_lab.processes[j].state==P_BLOCKED){active=1;break;} if(!active)break;scheduler_step();} }

void scheduler_reset_runtime(void){
    g_lab.tick=0;g_lab.ganttCount=0;g_lab.contextSwitches=0;g_lab.preemptions=0;g_lab.dispatches=0;g_lab.idlePeriods=0;
    for(int i=0;i<g_lab.computerCount;i++){Computer *c=&g_lab.computers[i];c->cpuUsed=0;c->ramUsed=0;c->currentPid=-1;if(c->status!=PC_FAILED)c->status=PC_IDLE;}
    for(int i=0;i<g_lab.processCount;i++){Process *p=&g_lab.processes[i];if(p->state!=P_FAILED){p->state=P_READY;p->remaining=p->burst;p->waiting=0;p->turnaround=0;p->response=-1;p->start=-1;p->completion=-1;p->assignedComputer=-1;p->quantumUsed=0;}}
    rebuild_dynamic_priorities(); lab_log("KERNEL","Runtime reset");
}

void fail_computer(int id){Computer*c=find_computer(id);if(!c)return;if(c->currentPid>0){Process*p=find_process(c->currentPid);if(p){p->state=P_PREEMPTED;p->assignedComputer=-1;p->quantumUsed=0;lab_log("RESOURCE","P%02d interrupted by PC-%02d failure → PREEMPTED",p->pid,id);}}c->currentPid=-1;c->cpuUsed=0;c->ramUsed=0;c->status=PC_FAILED;lab_log("ERROR","FAILURE DETECTED on PC-%02d",id);lab_log("SCHEDULER","RESCHEDULING requested after PC-%02d failure",id);}
void recover_computer(int id){Computer*c=find_computer(id);if(!c)return;c->status=PC_IDLE;c->temperature=40;c->currentPid=-1;lab_log("RESOURCE","RECOVERY COMPLETE → PC-%02d ONLINE",id);}

void compute_metrics(double *avgWait,double *avgTurn,double *avgResp,double *throughput,double *cpuUtil,double *fairness,int *starvation){
    double sw=0,st=0,sr=0,fsum=0,fsum2=0;int n=0,nr=0,done=0,star=0;
    for(int i=0;i<g_lab.processCount;i++){
        Process*p=&g_lab.processes[i];
        if(p->state!=P_FAILED){
            n++; sw+=p->waiting;
            double t=p->completion>=0?p->completion-p->arrival:g_lab.tick-p->arrival; if(t<0)t=0; st+=t;
            if(p->response>=0){sr+=p->response;nr++;}
            double share=(double)p->burst/(double)(p->burst+p->waiting+1); fsum+=share; fsum2+=share*share;
        }
        if(p->state==P_COMPLETED) done++;
        if(p->starvationRisk) star++;
    }
    *avgWait=n?sw/n:0; *avgTurn=n?st/n:0; *avgResp=nr?sr/nr:0; *throughput=g_lab.tick?((double)done/g_lab.tick):0;
    if(g_lab.tick>0 && g_lab.config.computerCount>0){
        double busy=0; for(int i=0;i<g_lab.ganttCount;i++) if(g_lab.gantt[i].pid>0) busy += g_lab.gantt[i].end-g_lab.gantt[i].start;
        *cpuUtil = busy / ((double)g_lab.tick * g_lab.config.computerCount) * 100.0;
    } else {
        double totalcpu=0; for(int i=0;i<g_lab.computerCount && i<g_lab.config.computerCount;i++) totalcpu+=g_lab.computers[i].cpuUsed;
        *cpuUtil=g_lab.config.computerCount?totalcpu/g_lab.config.computerCount:0;
    }
    *fairness=(n && fsum2>0)?(fsum*fsum)/(n*fsum2):1.0; *starvation=star;
}
int bankers_check(char *sequence,size_t sequenceSize){
    if(g_lab.deadlockInjected){snprintf(sequence,sequenceSize,"P%02d ↔ P%02d",g_lab.processCount?g_lab.processes[0].pid:1,g_lab.processCount>1?g_lab.processes[1].pid:2);return 0;}
    int totalCPU=0,totalRAM=0,totalGPU=0;for(int i=0;i<g_lab.computerCount && i<g_lab.config.computerCount;i++){Computer*c=&g_lab.computers[i];if(c->status!=PC_FAILED&&c->status!=PC_OFFLINE){totalCPU+=c->cpuCapacity;totalRAM+=c->ramTotal;totalGPU+=c->gpu;}}
    int allocCPU=0,allocRAM=0,allocGPU=0;for(int i=0;i<g_lab.processCount;i++){Process*p=&g_lab.processes[i];if(p->state==P_RUNNING){allocCPU+=p->cpuReq;allocRAM+=p->ramReq;allocGPU+=p->gpuRequired;}}
    int workCPU=totalCPU-allocCPU,workRAM=totalRAM-allocRAM,workGPU=totalGPU-allocGPU;int finish[MAX_PROCESSES]={0};char seq[512]="";int changed=1,count=0;
    while(changed){changed=0;for(int i=0;i<g_lab.processCount;i++){Process*p=&g_lab.processes[i];if(finish[i]||p->state==P_COMPLETED||p->state==P_FAILED||p->state==P_SUSPENDED){finish[i]=1;continue;}int needCPU=p->state==P_RUNNING?0:p->cpuReq;int needRAM=p->state==P_RUNNING?0:p->ramReq;int needGPU=p->state==P_RUNNING?0:p->gpuRequired;if(needCPU<=workCPU&&needRAM<=workRAM&&needGPU<=workGPU){finish[i]=1;workCPU+=p->cpuReq;workRAM+=p->ramReq;workGPU+=p->gpuRequired;char t[24];snprintf(t,sizeof(t),"%sP%02d",count?" → ":"",p->pid);strncat(seq,t,sizeof(seq)-strlen(seq)-1);count++;changed=1;}}}
    for(int i=0;i<g_lab.processCount;i++) if(!finish[i]){snprintf(sequence,sequenceSize,"UNSAFE: P%02d cannot finish",g_lab.processes[i].pid);return 0;}
    snprintf(sequence,sequenceSize,"%s",seq[0]?seq:"No active processes");return 1;
}
void inject_deadlock(void){g_lab.deadlockInjected=1;lab_log("ERROR","Synthetic resource cycle injected for deadlock demonstration");}
void clear_deadlock(void){g_lab.deadlockInjected=0;lab_log("RESOURCE","Deadlock simulation cleared");}

static void add_demo_process(const char*s,const char*t,int pr,int ar,int bu,int cpu,int ram,int gpu,const char*sw,int dl,int io){create_process_ex(s,t,pr,ar,bu,cpu,ram,gpu,sw,dl,io,"DEMO",0.0);}


static void clear_workload_only(void){
    g_lab.processCount=0; g_lab.historyCount=0; g_lab.ganttCount=0; g_lab.tick=0; g_lab.nextPid=1;
    g_lab.contextSwitches=0; g_lab.preemptions=0; g_lab.dispatches=0; g_lab.idlePeriods=0; g_lab.deadlockInjected=0;
    for(int i=0;i<g_lab.computerCount;i++){Computer*c=&g_lab.computers[i];c->cpuUsed=0;c->ramUsed=0;c->currentPid=-1;if(c->status!=PC_OFFLINE&&c->status!=PC_MAINTENANCE)c->status=PC_IDLE;}
    g_lab.logCount=0;
}

int load_scenario(const char *name){
    if(!name) return 0;
    clear_workload_only();
    if(eqi(name,"BALANCED")){
        add_demo_process("Student A","GCC Build",7,0,8,35,4,0,"GCC",24,3);
        add_demo_process("Student B","Python Analytics",6,1,10,45,6,0,"Python",28,5);
        add_demo_process("Student C","CUDA Kernel",9,2,12,70,8,1,"CUDA",20,3);
        add_demo_process("Student D","MATLAB Model",5,3,11,55,8,0,"MATLAB",30,6);
        add_demo_process("Student E","Java Tests",4,4,7,30,4,0,"Java",34,2);
        add_demo_process("Student F","Blender Render",8,5,15,75,16,1,"Blender",26,4);
    }else if(eqi(name,"STARVATION")){
        add_demo_process("Student L","Long Low-Priority Job",1,0,20,30,4,0,"GCC",80,4);
        for(int i=0;i<7;i++){char task[64];snprintf(task,sizeof(task),"Urgent Batch %d",i+1);create_process_ex("Priority User",task,9-(i%2),i+1,5+(i%3),35,4,0,"GCC",20+i,2,"SCENARIO",0.0);}
        if(g_lab.processCount){g_lab.processes[0].waiting=25;g_lab.processes[0].starvationRisk=1;}
    }else if(eqi(name,"GPU BOTTLENECK")){
        for(int i=0;i<9;i++){char task[64];snprintf(task,sizeof(task),"GPU Workload %d",i+1);create_process_ex("AI Lab",task,6+(i%4),i,10+(i%5),65,8+(i%2)*8,1,i%2?"TensorFlow":"CUDA",25+i,4,"SCENARIO",0.0);}
    }else if(eqi(name,"DEADLINE RUSH")){
        for(int i=0;i<8;i++){char task[64];snprintf(task,sizeof(task),"Deadline Job %d",i+1);create_process_ex("Deadline Lab",task,3+(i%5),i,6+(i%4),40+(i%3)*10,4+(i%3)*2,0,i%2?"Python":"GCC",8+i,3+(i%4),"SCENARIO",0.0);}
    }else if(eqi(name,"EMPTY")){
        lab_log("KERNEL","Empty workload loaded");
        return 1;
    }else{
        lab_reset();
        return 1;
    }
    for(int i=0;i<g_lab.processCount;i++) if(eqi(g_lab.processes[i].source,"DEMO")) safe_copy(g_lab.processes[i].source,"SCENARIO",sizeof(g_lab.processes[i].source));
    rebuild_dynamic_priorities();
    lab_log("KERNEL","Scenario loaded: %s (%d processes)",name,g_lab.processCount);
    return 1;
}

static int cmp_ints(const void *a,const void *b){int x=*(const int*)a,y=*(const int*)b;return (x>y)-(x<y);}

int run_host_benchmark(const char *type, int scale, BenchmarkResult *result){
    if(!result) return 0;
    if(scale<1) scale=1;
    if(scale>5) scale=5;
    memset(result,0,sizeof(*result));
    safe_copy(result->type,type&&type[0]?type:"SORT",sizeof(result->type));
    clock_t start=clock(); unsigned long checksum=0;
    if(eqi(result->type,"SORT")){
        int n=12000*scale; int *a=(int*)malloc(sizeof(int)*n); if(!a)return 0;
        unsigned int x=2166136261u; for(int i=0;i<n;i++){x=x*1664525u+1013904223u;a[i]=(int)(x&0x7fffffff);}
        qsort(a,n,sizeof(int),cmp_ints); checksum=(unsigned long)a[n/2]+(unsigned long)a[n-1]; free(a);
    }else if(eqi(result->type,"MEMORY")){
        size_t n=(size_t)4*1024*1024*scale; unsigned char *a=(unsigned char*)malloc(n),*b=(unsigned char*)malloc(n); if(!a||!b){free(a);free(b);return 0;}
        for(size_t i=0;i<n;i++)a[i]=(unsigned char)(i*31u);
        for(int r=0;r<8;r++){memcpy(b,a,n);checksum+=b[(r*7919u)%n];unsigned char*tmp=a;a=b;b=tmp;} free(a);free(b);
    }else{
        volatile double acc=0.5; long loops=2200000L*scale; for(long i=1;i<=loops;i++)acc += (double)((i%97)+1)/(double)((i%31)+1); checksum=(unsigned long)fmod(acc,4294967291.0); safe_copy(result->type,"CPU",sizeof(result->type));
    }
    clock_t end=clock(); result->measuredMs=((double)(end-start)*1000.0)/(double)CLOCKS_PER_SEC;
    if(result->measuredMs<0.01) result->measuredMs=0.01;
    result->checksum=checksum;
    int burst=(int)ceil(result->measuredMs/2.5); if(burst<1)burst=1;if(burst>60)burst=60; result->suggestedBurst=burst;
    lab_log("KERNEL","Host benchmark %s scale=%d measured %.2f ms → suggested burst %d",result->type,scale,result->measuredMs,result->suggestedBurst);
    return 1;
}
void lab_reset(void){
    memset(&g_lab,0,sizeof(g_lab));g_lab.nextPid=1;g_lab.config.computerCount=8;g_lab.config.defaultQuantum=3;g_lab.config.agingFactor=0.18;g_lab.config.preemption=1;g_lab.config.agingEnabled=1;g_lab.config.resourceAware=1;g_lab.config.algorithm=ALG_ADAPTIVE;g_lab.config.contextSwitchCostUs=200;
    const char *soft[]={"Python,VS Code,GCC,Java","Python,TensorFlow,CUDA,VS Code","MATLAB,Python,VS Code","Blender,Python,CUDA","AutoCAD,Python,VS Code","Java,GCC,VS Code","Python,TensorFlow,VS Code","Python,GCC,Java,VS Code"};
    for(int i=0;i<8;i++){Computer*c=&g_lab.computers[g_lab.computerCount++];memset(c,0,sizeof(*c));c->id=i+1;c->cpuCapacity=(i%3==0)?95:80;c->ramTotal=(i%2==0)?16:32;c->gpu=(i==1||i==3||i==6);c->network=90-i*2;c->temperature=39+i;c->currentPid=-1;safe_copy(c->software,soft[i],sizeof(c->software));c->status=PC_IDLE;}
    add_demo_process("Aarav","Matrix Multiply",9,0,12,55,8,0,"GCC",30,4);
    add_demo_process("Diya","CNN Training",10,1,20,85,16,1,"CUDA",24,7);
    add_demo_process("Ishaan","QuickSort Benchmark",4,2,5,30,4,0,"GCC",40,2);
    add_demo_process("Meera","MATLAB Simulation",7,3,14,60,8,0,"MATLAB",34,5);
    add_demo_process("Rohan","Blender Render",8,4,18,80,16,1,"Blender",28,6);
    add_demo_process("Ananya","Java Compiler",3,5,7,35,4,0,"Java",45,3);
    add_demo_process("Kabir","TensorFlow Lab",9,6,16,70,12,0,"TensorFlow",22,8);
    add_demo_process("Sara","Graph Traversal",2,7,4,25,2,0,"GCC",50,2);
    add_demo_process("Vihaan","AutoCAD Export",6,8,11,55,8,0,"AutoCAD",36,5);
    add_demo_process("Nila","OS Thread Test",5,9,6,40,4,0,"GCC",44,4);
    add_demo_process("Arjun","Data Preprocess",1,0,15,45,8,0,"Python",55,9);
    add_demo_process("Tara","CUDA Vector Add",10,10,3,70,8,1,"CUDA",18,3);
    add_demo_process("Dev","Java Sorting",3,11,8,35,4,0,"Java",52,2);
    add_demo_process("Maya","ML Inference",8,12,9,65,10,0,"TensorFlow",32,4);
    add_demo_process("Neil","File I/O Stress",1,0,19,30,6,0,"Python",60,10);
    if(g_lab.processCount>10){g_lab.processes[10].waiting=19;g_lab.processes[10].starvationRisk=1;}
    rebuild_dynamic_priorities();g_lab.logCount=0;lab_log("KERNEL","LABOS boot sequence complete");lab_log("RESOURCE","8 laboratory computers detected");lab_log("QUEUE","15 demo processes loaded");
}
void lab_init(void){lab_reset();}

int save_state(const char *path){FILE*f=fopen(path,"wb");if(!f)return 0;size_t n=fwrite(&g_lab,sizeof(g_lab),1,f);fclose(f);return n==1;}
int load_state(const char *path){FILE*f=fopen(path,"rb");if(!f)return 0;LabState tmp;if(fread(&tmp,sizeof(tmp),1,f)!=1){fclose(f);return 0;}fclose(f);g_lab=tmp;return 1;}
