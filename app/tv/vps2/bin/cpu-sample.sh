#!/bin/sh
# Patefona TV: CPU/RSS of the playout cgroup vs the render, sampled over N seconds (default 30).
N=${1:-30}
cg=/sys/fs/cgroup/system.slice/patefona-tv.service
u0=$(awk '/usage_usec/{print $2}' $cg/cpu.stat); sleep "$N"; u1=$(awk '/usage_usec/{print $2}' $cg/cpu.stat)
echo "playout cgroup CPU over ${N}s: $(python3 -c "print(round(($u1-$u0)/1e4/$N,2))")% of one core; mem $(( $(cat $cg/memory.current) / 1048576 )) MB"
ps -eo pid,ni,pcpu,rss,etimes,args --sort=-pcpu | grep -E '[f]fmpeg|[t]v-playout' | cut -c1-120
uptime
free -m | head -2
