CC ?= gcc
CFLAGS = -O2 -Wall -Wextra -std=c11 -Iinclude
SRC = src/server.c src/labos.c src/json.c
TARGET = labos_server

ifeq ($(OS),Windows_NT)
  LIBS = -lws2_32 -lm
  TARGET = labos_server.exe
else
  LIBS = -lm
endif

all:
	$(CC) $(CFLAGS) $(SRC) -o $(TARGET) $(LIBS)

clean:
	rm -f labos_server labos_server.exe
