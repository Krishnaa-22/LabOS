#include "labos.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>

#ifdef _WIN32
#define _WINSOCK_DEPRECATED_NO_WARNINGS
#include <winsock2.h>
#include <ws2tcpip.h>
#pragma comment(lib,"ws2_32.lib")
typedef SOCKET socket_t;
#define CLOSESOCK closesocket
#else
#include <unistd.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
typedef int socket_t;
#define INVALID_SOCKET (-1)
#define SOCKET_ERROR (-1)
#define CLOSESOCK close
#endif

#define PORT 8787
#define REQ_SIZE 65536
#define JSON_SIZE 262144

static int json_int(const char*b,const char*k,int d){char p[128];snprintf(p,sizeof(p),"\"%s\"",k);char*x=strstr((char*)b,p);if(!x)return d;x=strchr(x,':');return x?atoi(x+1):d;}
static double json_double(const char*b,const char*k,double d){char p[128];snprintf(p,sizeof(p),"\"%s\"",k);char*x=strstr((char*)b,p);if(!x)return d;x=strchr(x,':');return x?atof(x+1):d;}
static void json_str(const char*b,const char*k,char*out,size_t n,const char*d){snprintf(out,n,"%s",d?d:"");char p[128];snprintf(p,sizeof(p),"\"%s\"",k);char*x=strstr((char*)b,p);if(!x)return;x=strchr(x,':');if(!x)return;x++;while(*x&&isspace((unsigned char)*x))x++;if(*x!='\"')return;x++;size_t j=0;while(*x&&*x!='\"'&&j+1<n){if(*x=='\\'&&x[1])x++;out[j++]=*x++;}out[j]=0;}

static const char*mime(const char*p){const char*e=strrchr(p,'.');if(!e)return"text/plain";if(!strcmp(e,".html"))return"text/html; charset=utf-8";if(!strcmp(e,".css"))return"text/css";if(!strcmp(e,".js"))return"application/javascript";if(!strcmp(e,".svg"))return"image/svg+xml";return"application/octet-stream";}
static void send_raw(socket_t c,const char*status,const char*type,const char*body,size_t len){char h[512];int n=snprintf(h,sizeof(h),"HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %zu\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n",status,type,len);send(c,h,n,0);if(len)send(c,body,(int)len,0);}
static void send_json(socket_t c,const char*b){send_raw(c,"200 OK","application/json; charset=utf-8",b,strlen(b));}
static void send_file(socket_t c,const char*url){char path[1024];if(!strcmp(url,"/"))url="/index.html";if(strstr(url,"..")){send_raw(c,"403 Forbidden","text/plain","Forbidden",9);return;}snprintf(path,sizeof(path),"web%s",url);FILE*f=fopen(path,"rb");if(!f){send_raw(c,"404 Not Found","text/plain","Not found",9);return;}fseek(f,0,SEEK_END);long sz=ftell(f);rewind(f);char*buf=(char*)malloc(sz?sz:1);if(sz)fread(buf,1,sz,f);fclose(f);send_raw(c,"200 OK",mime(path),buf,(size_t)sz);free(buf);}

static void api(socket_t c,const char*method,const char*path,const char*body){char out[JSON_SIZE];out[0]=0;
    if(!strcmp(method,"GET")&&!strcmp(path,"/api/state")){json_state(out,sizeof(out));send_json(c,out);return;}
    if(!strcmp(method,"GET")&&!strcmp(path,"/api/deadlock")){json_deadlock(out,sizeof(out));send_json(c,out);return;}
    if(!strcmp(method,"GET")&&!strcmp(path,"/api/compare")){
        LabState original=g_lab;
        const char *names[]={"FCFS","SJF","SRTF","PRIORITY","ROUND ROBIN","PRIORITY + AGING","ADAPTIVE"};
        size_t used=0; used += (size_t)snprintf(out+used,sizeof(out)-used,"{\"results\":[");
        for(int i=0;i<7;i++){
            g_lab=original; g_lab.config.algorithm=(Algorithm)i; g_lab.paused=0; scheduler_reset_runtime(); scheduler_run(600);
            double aw,at,ar,tp,cu,fa; int st; compute_metrics(&aw,&at,&ar,&tp,&cu,&fa,&st);
            used += (size_t)snprintf(out+used,sizeof(out)-used,"%s{\"name\":\"%s\",\"wait\":%.3f,\"turn\":%.3f,\"response\":%.3f,\"util\":%.3f,\"throughput\":%.5f,\"switches\":%d,\"starvation\":%d,\"ticks\":%d}",i?",":"",names[i],aw,at,ar,cu,tp,g_lab.contextSwitches,st,g_lab.tick);
        }
        snprintf(out+used,sizeof(out)-used,"]}"); g_lab=original; send_json(c,out); return;
    }
    if(strcmp(method,"POST")){send_raw(c,"405 Method Not Allowed","application/json","{\"ok\":false}",12);return;}
    if(!strcmp(path,"/api/process/create")){char student[96],task[96],sw[96],source[24];json_str(body,"student",student,sizeof(student),"Student");json_str(body,"task",task,sizeof(task),"Task");json_str(body,"software",sw,sizeof(sw),"Python");json_str(body,"source",source,sizeof(source),"MANUAL");int pid=create_process_ex(student,task,json_int(body,"priority",5),json_int(body,"arrival",g_lab.tick),json_int(body,"burst",8),json_int(body,"cpuReq",40),json_int(body,"ramReq",4),json_int(body,"gpuRequired",0),sw,json_int(body,"deadline",g_lab.tick+30),json_int(body,"ioReq",3),source,json_double(body,"measuredMs",0.0));snprintf(out,sizeof(out),"{\"ok\":%s,\"pid\":%d}",pid>0?"true":"false",pid);save_state("data/state.bin");send_json(c,out);return;}
    if(!strcmp(path,"/api/benchmark")){char type[32];json_str(body,"type",type,sizeof(type),"CPU");BenchmarkResult r;if(!run_host_benchmark(type,json_int(body,"scale",2),&r)){send_raw(c,"500 Internal Server Error","application/json","{\"ok\":false,\"error\":\"benchmark failed\"}",39);return;}snprintf(out,sizeof(out),"{\"ok\":true,\"type\":\"%s\",\"measuredMs\":%.3f,\"suggestedBurst\":%d,\"checksum\":%lu}",r.type,r.measuredMs,r.suggestedBurst,r.checksum);send_json(c,out);return;}
    if(!strcmp(path,"/api/scenario")){char name[64];json_str(body,"name",name,sizeof(name),"BALANCED");int ok=load_scenario(name);save_state("data/state.bin");snprintf(out,sizeof(out),"{\"ok\":%s,\"scenario\":\"%s\",\"processes\":%d}",ok?"true":"false",name,g_lab.processCount);send_json(c,out);return;}
    if(!strcmp(path,"/api/whatif")){char alg[64];json_str(body,"algorithm",alg,sizeof(alg),algorithm_name(g_lab.config.algorithm));json_whatif(out,sizeof(out),json_int(body,"computerCount",g_lab.config.computerCount),json_int(body,"taskCount",g_lab.processCount),json_int(body,"avgBurst",8),json_int(body,"gpuMachines",3),json_int(body,"failureRate",0),algorithm_from_string(alg));send_json(c,out);return;}
    if(!strcmp(path,"/api/process/action")){char a[32];json_str(body,"action",a,sizeof(a),"");int ok=process_action(json_int(body,"pid",-1),a);snprintf(out,sizeof(out),"{\"ok\":%s}",ok?"true":"false");save_state("data/state.bin");send_json(c,out);return;}
    if(!strcmp(path,"/api/heap")){char a[32];json_str(body,"action",a,sizeof(a),"");int pid=-1;if(!strcmp(a,"peek"))pid=heap_peek_pid();else if(!strcmp(a,"remove"))pid=heap_remove_max();else if(!strcmp(a,"aging"))age_processes();else if(!strcmp(a,"heapify"))rebuild_dynamic_priorities();snprintf(out,sizeof(out),"{\"ok\":true,\"pid\":%d}",pid);save_state("data/state.bin");send_json(c,out);return;}
    if(!strcmp(path,"/api/scheduler")){char a[32],alg[64];json_str(body,"action",a,sizeof(a),"step");json_str(body,"algorithm",alg,sizeof(alg),algorithm_name(g_lab.config.algorithm));g_lab.config.algorithm=algorithm_from_string(alg);g_lab.config.defaultQuantum=json_int(body,"quantum",g_lab.config.defaultQuantum);g_lab.config.preemption=json_int(body,"preemption",g_lab.config.preemption);g_lab.config.agingEnabled=json_int(body,"aging",g_lab.config.agingEnabled);g_lab.config.resourceAware=json_int(body,"resourceAware",g_lab.config.resourceAware);if(!strcmp(a,"step")){g_lab.paused=0;scheduler_step();}else if(!strcmp(a,"run")){g_lab.paused=0;scheduler_run(json_int(body,"ticks",50));}else if(!strcmp(a,"pause")){g_lab.paused=1;lab_log("KERNEL","Scheduler paused");}else if(!strcmp(a,"reset")){scheduler_reset_runtime();}save_state("data/state.bin");snprintf(out,sizeof(out),"{\"ok\":true,\"tick\":%d}",g_lab.tick);send_json(c,out);return;}
    if(!strcmp(path,"/api/computer")){char a[32];json_str(body,"action",a,sizeof(a),"");int id=json_int(body,"id",-1);if(!strcmp(a,"fail"))fail_computer(id);else if(!strcmp(a,"recover"))recover_computer(id);save_state("data/state.bin");send_json(c,"{\"ok\":true}");return;}
    if(!strcmp(path,"/api/deadlock")){char a[32];json_str(body,"action",a,sizeof(a),"check");if(!strcmp(a,"inject"))inject_deadlock();else if(!strcmp(a,"clear"))clear_deadlock();json_deadlock(out,sizeof(out));save_state("data/state.bin");send_json(c,out);return;}
    if(!strcmp(path,"/api/config")){g_lab.config.computerCount=json_int(body,"computerCount",g_lab.config.computerCount);if(g_lab.config.computerCount<1)g_lab.config.computerCount=1;if(g_lab.config.computerCount>g_lab.computerCount)g_lab.config.computerCount=g_lab.computerCount;g_lab.config.defaultQuantum=json_int(body,"defaultQuantum",g_lab.config.defaultQuantum);g_lab.config.agingFactor=json_double(body,"agingFactor",g_lab.config.agingFactor);g_lab.config.contextSwitchCostUs=json_int(body,"contextSwitchCostUs",g_lab.config.contextSwitchCostUs);lab_log("KERNEL","Lab configuration updated");save_state("data/state.bin");send_json(c,"{\"ok\":true}");return;}
    if(!strcmp(path,"/api/reset")){lab_reset();save_state("data/state.bin");send_json(c,"{\"ok\":true}");return;}
    send_raw(c,"404 Not Found","application/json","{\"ok\":false,\"error\":\"unknown endpoint\"}",39);
}

static void handle(socket_t c){char req[REQ_SIZE+1];int got=recv(c,req,REQ_SIZE,0);if(got<=0)return;req[got]=0;char method[16],path[512];if(sscanf(req,"%15s %511s",method,path)!=2)return;char*sep=strstr(req,"\r\n\r\n");char*body=sep?sep+4:(req+got);int content=0;char*cl=strstr(req,"Content-Length:");if(cl)content=atoi(cl+15);int have=sep?(int)(got-(body-req)):0;while(have<content && got<REQ_SIZE){int n=recv(c,req+got,REQ_SIZE-got,0);if(n<=0)break;got+=n;have+=n;req[got]=0;}
    if(!strncmp(path,"/api/",5))api(c,method,path,body);else send_file(c,path);
}

int main(void){
#ifdef _WIN32
    WSADATA w; if(WSAStartup(MAKEWORD(2,2),&w)!=0){fprintf(stderr,"Winsock init failed\n");return 1;}
#endif
    lab_init(); if(load_state("data/state.bin")) lab_log("KERNEL","Persistent state restored");
    socket_t s=socket(AF_INET,SOCK_STREAM,0);if(s==INVALID_SOCKET){perror("socket");return 1;}int yes=1;
#ifndef _WIN32
    setsockopt(s,SOL_SOCKET,SO_REUSEADDR,&yes,sizeof(yes));
#endif
    struct sockaddr_in a;memset(&a,0,sizeof(a));a.sin_family=AF_INET;a.sin_addr.s_addr=htonl(INADDR_ANY);a.sin_port=htons(PORT);
    if(bind(s,(struct sockaddr*)&a,sizeof(a))==SOCKET_ERROR){perror("bind");return 1;}if(listen(s,16)==SOCKET_ERROR){perror("listen");return 1;}
    printf("\nLABOS C Kernel Server\n---------------------\nhttp://localhost:%d\nPress Ctrl+C to stop.\n\n",PORT);
    for(;;){socket_t c=accept(s,NULL,NULL);if(c==INVALID_SOCKET)continue;handle(c);CLOSESOCK(c);}CLOSESOCK(s);
#ifdef _WIN32
    WSACleanup();
#endif
    return 0;
}
