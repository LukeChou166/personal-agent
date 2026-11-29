#!/bin/bash

# 构建去重集合
awk '!seen[$0]++' res.ai > /tmp/_a.tmp
awk '!seen[$0]++' res.human > /tmp/_b.tmp

A=$(wc -l < /tmp/_a.tmp)
B=$(wc -l < /tmp/_b.tmp)

# 交集
awk 'NR==FNR{s[$0]=1;next} s[$0]' /tmp/_a.tmp /tmp/_b.tmp | awk '!u[$0]++' > /tmp/_inter.tmp
INTER=$(wc -l < /tmp/_inter.tmp)

# A-B
awk 'NR==FNR{s[$0]=1;next} !s[$0]' /tmp/_b.tmp /tmp/_a.tmp > /tmp/_asub.tmp
A_SUB_B=$(wc -l < /tmp/_asub.tmp)

# B-A
awk 'NR==FNR{s[$0]=1;next} !s[$0]' /tmp/_a.tmp /tmp/_b.tmp > /tmp/_bsub.tmp
B_SUB_A=$(wc -l < /tmp/_bsub.tmp)

# 并集
cat /tmp/_a.tmp /tmp/_b.tmp | awk '!u[$0]++' > /tmp/_union.tmp
UNION=$(wc -l < /tmp/_union.tmp)

echo "ai去重行数: $A"
echo "人类去重行数: $B"
echo "交集 A∩B: $INTER"
echo "ai误召回 A-B: $A_SUB_B"
echo "ai漏召回 B-A: $B_SUB_A"
echo "并集 A∪B: $UNION"

rm -f /tmp/_a.tmp /tmp/_b.tmp /tmp/_inter.tmp /tmp/_asub.tmp /tmp/_bsub.tmp /tmp/_union.tmp

