#include "labos.h"
#include <stdio.h>
#include <string.h>
#include <stdarg.h>

static void app(char *b,size_t n,const char *fmt,...){size_t l=strlen(b);if(l>=n-1)return;va_list ap;va_start(ap,fmt);vsnprintf(b+l,n-l,fmt,ap);va_end(ap);}
static void esc(char*out,size_t n,const char*in){size_t j=0;for(size_t i=0;in&&in[i]&&j+2<n;i++){unsigned char c=in[i];if(c=='"'||c=='\\'){out[j++]='\\';out[j++]=c;}else if(c=='\n'){out[j++]='\\';out[j++]='n';}else if(c>=32)out[j++]=c;}out[j]=0;}

void json_state(char *buf,size_t size){
    buf[0]=0;double aw,at,ar,tp,cu,fa;int st;compute_metrics(&aw,&at,&ar,&tp,&cu,&fa,&st);
    app(buf,size,"{\"tick\":%d,\"nextPid\":%d,\"config\":{\"computerCount\":%d,\"defaultQuantum\":%d,\"agingFactor\":%.3f,\"preemption\":%d,\"agingEnabled\":%d,\"resourceAware\":%d,\"algorithm\":\"%s\",\"contextSwitchCostUs\":%d},",g_lab.tick,g_lab.nextPid,g_lab.config.computerCount,g_lab.config.defaultQuantum,g_lab.config.agingFactor,g_lab.config.preemption,g_lab.config.agingEnabled,g_lab.config.resourceAware,algorithm_name(g_lab.config.algorithm),g_lab.config.contextSwitchCostUs);
    app(buf,size,"\"counters\":{\"contextSwitches\":%d,\"preemptions\":%d,\"dispatches\":%d,\"idlePeriods\":%d},",g_lab.contextSwitches,g_lab.preemptions,g_lab.dispatches,g_lab.idlePeriods);
    app(buf,size,"\"metrics\":{\"avgWait\":%.2f,\"avgTurnaround\":%.2f,\"avgResponse\":%.2f,\"throughput\":%.4f,\"cpuUtil\":%.2f,\"fairness\":%.3f,\"starvation\":%d},",aw,at,ar,tp,cu,fa,st);
    app(buf,size,"\"processes\":[");for(int i=0;i<g_lab.processCount;i++){Process*p=&g_lab.processes[i];char s[192],t[192],sw[192];esc(s,sizeof(s),p->student);esc(t,sizeof(t),p->task);esc(sw,sizeof(sw),p->software);char src[64];esc(src,sizeof(src),p->source);app(buf,size,"%s{\"pid\":%d,\"jobId\":%d,\"student\":\"%s\",\"task\":\"%s\",\"arrival\":%d,\"burst\":%d,\"remaining\":%d,\"basePriority\":%d,\"dynamicPriority\":%.2f,\"state\":\"%s\",\"cpuReq\":%d,\"ramReq\":%d,\"gpuRequired\":%d,\"software\":\"%s\",\"deadline\":%d,\"ioReq\":%d,\"waiting\":%d,\"turnaround\":%d,\"response\":%d,\"start\":%d,\"completion\":%d,\"assignedComputer\":%d,\"starvationRisk\":%d,\"source\":\"%s\",\"measuredMs\":%.3f}",i?",":"",p->pid,p->jobId,s,t,p->arrival,p->burst,p->remaining,p->basePriority,p->dynamicPriority,state_name(p->state),p->cpuReq,p->ramReq,p->gpuRequired,sw,p->deadline,p->ioReq,p->waiting,p->turnaround,p->response,p->start,p->completion,p->assignedComputer,p->starvationRisk,src,p->measuredMs);}
    app(buf,size,"],\"computers\":[");for(int i=0;i<g_lab.computerCount;i++){Computer*c=&g_lab.computers[i];char sw[512];esc(sw,sizeof(sw),c->software);app(buf,size,"%s{\"id\":%d,\"cpuCapacity\":%d,\"cpuUsed\":%d,\"ramTotal\":%d,\"ramUsed\":%d,\"gpu\":%d,\"network\":%d,\"temperature\":%d,\"currentPid\":%d,\"software\":\"%s\",\"status\":\"%s\"}",i?",":"",c->id,c->cpuCapacity,c->cpuUsed,c->ramTotal,c->ramUsed,c->gpu,c->network,c->temperature,c->currentPid,sw,pc_status_name(c->status));}
    app(buf,size,"],\"heap\":[");int h[MAX_PROCESSES],hn=0;heap_order(h,&hn);for(int i=0;i<hn;i++){Process*p=&g_lab.processes[h[i]];app(buf,size,"%s{\"pid\":%d,\"priority\":%d,\"dynamic\":%.2f}",i?",":"",p->pid,p->basePriority,p->dynamicPriority);}app(buf,size,"],");
    app(buf,size,"\"gantt\":[");for(int i=0;i<g_lab.ganttCount;i++){GanttSlice*s=&g_lab.gantt[i];app(buf,size,"%s{\"computerId\":%d,\"pid\":%d,\"start\":%d,\"end\":%d,\"reason\":\"%s\"}",i?",":"",s->computerId,s->pid,s->start,s->end,s->reason);}app(buf,size,"],");
    app(buf,size,"\"logs\":[");int start=g_lab.logCount>180?g_lab.logCount-180:0;for(int i=start;i<g_lab.logCount;i++){LogEntry*e=&g_lab.logs[i];char m[384];esc(m,sizeof(m),e->message);app(buf,size,"%s{\"time\":%d,\"type\":\"%s\",\"message\":\"%s\"}",i>start?",":"",e->time,e->type,m);}app(buf,size,"],");
    app(buf,size,"\"history\":[");for(int i=0;i<g_lab.historyCount;i++){Process*p=&g_lab.history[i];char t[192],s[192];esc(t,sizeof(t),p->task);esc(s,sizeof(s),p->student);app(buf,size,"%s{\"pid\":%d,\"student\":\"%s\",\"task\":\"%s\",\"start\":%d,\"completion\":%d,\"waiting\":%d,\"turnaround\":%d,\"computer\":%d}",i?",":"",p->pid,s,t,p->start,p->completion,p->waiting,p->turnaround,p->assignedComputer);}app(buf,size,"]}");
}

void json_deadlock(char *buf,size_t size){char seq[512];int safe=bankers_check(seq,sizeof(seq));snprintf(buf,size,"{\"safe\":%s,\"sequence\":\"%s\",\"injected\":%s}",safe?"true":"false",seq,g_lab.deadlockInjected?"true":"false");}


void json_whatif(char *buf,size_t size,int computerCount,int taskCount,int avgBurst,int gpuMachines,int failureRate,Algorithm algorithm){
    LabState original=g_lab;
    double baw,bat,bar,btp,bcu,bfa; int bst;
    g_lab=original; g_lab.paused=0; scheduler_reset_runtime(); scheduler_run(1500);
    compute_metrics(&baw,&bat,&bar,&btp,&bcu,&bfa,&bst); int baseTicks=g_lab.tick;

    g_lab=original; g_lab.paused=0;
    if(computerCount<1) computerCount=1;
    if(computerCount>g_lab.computerCount) computerCount=g_lab.computerCount;
    g_lab.config.computerCount=computerCount; g_lab.config.algorithm=algorithm;
    if(gpuMachines<0) gpuMachines=0;
    if(gpuMachines>computerCount) gpuMachines=computerCount;
    for(int i=0;i<g_lab.computerCount;i++)g_lab.computers[i].gpu=(i<gpuMachines);
    if(taskCount<1) taskCount=1;
    if(taskCount>MAX_PROCESSES) taskCount=MAX_PROCESSES;
    if(taskCount<g_lab.processCount)g_lab.processCount=taskCount;
    while(g_lab.processCount<taskCount){
        int i=g_lab.processCount; Process *base=original.processCount?&original.processes[i%original.processCount]:NULL; char task[96];snprintf(task,sizeof(task),"Generated Workload %d",i+1);
        create_process_ex("What-If",task,base?base->basePriority:5,i,avgBurst>0?avgBurst:8,base?base->cpuReq:40,base?base->ramReq:4,base?base->gpuRequired:0,base?base->software:"GCC",i+40,base?base->ioReq:3,"WHATIF",0.0);
    }
    if(avgBurst<1) avgBurst=1;
    for(int i=0;i<g_lab.processCount;i++){int v=avgBurst+((i%5)-2);if(v<1)v=1;g_lab.processes[i].burst=v;g_lab.processes[i].remaining=v;}
    if(failureRate<0) failureRate=0;
    if(failureRate>100) failureRate=100;
    int failures=(computerCount*failureRate+99)/100;
    for(int i=0;i<computerCount;i++)g_lab.computers[i].status=(i>=computerCount-failures&&failures>0)?PC_FAILED:PC_IDLE;
    scheduler_reset_runtime(); scheduler_run(1800);
    double saw,sat,sar,stp,scu,sfa;int sst;compute_metrics(&saw,&sat,&sar,&stp,&scu,&sfa,&sst);int scenarioTicks=g_lab.tick;
    snprintf(buf,size,"{\"baseline\":{\"wait\":%.3f,\"turn\":%.3f,\"response\":%.3f,\"util\":%.3f,\"throughput\":%.5f,\"fairness\":%.4f,\"starvation\":%d,\"ticks\":%d},\"scenario\":{\"wait\":%.3f,\"turn\":%.3f,\"response\":%.3f,\"util\":%.3f,\"throughput\":%.5f,\"fairness\":%.4f,\"starvation\":%d,\"ticks\":%d,\"computers\":%d,\"tasks\":%d,\"avgBurst\":%d,\"gpuMachines\":%d,\"failureRate\":%d,\"algorithm\":\"%s\"}}",baw,bat,bar,bcu,btp,bfa,bst,baseTicks,saw,sat,sar,scu,stp,sfa,sst,scenarioTicks,computerCount,taskCount,avgBurst,gpuMachines,failureRate,algorithm_name(algorithm));
    g_lab=original;
}
