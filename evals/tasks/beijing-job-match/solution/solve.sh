#!/bin/bash
set -euo pipefail

# oracle：直接生成含标准答案 45 个 job_id 的 CSV。
# 注意：仅用于验证 verifier 逻辑正确，不代表 agent 联网检索的真实结果。
python3 - <<'PY'
import csv
from datetime import date

JOB_IDS = [
    "232501902", "232502202", "232502305", "232502404", "232502502",
    "232502601", "232502701", "242502801", "232502902", "232503001",
    "232503203", "232503301", "219910306", "230526802", "230527401",
    "230527501", "230529702", "230529901", "220633302", "220633704",
    "820736703", "240945201", "241046809", "221047101", "231048101",
    "241048902", "241049002", "221150401", "221150901", "231153201",
    "231154102", "231154201", "821456201", "231457101", "241368001",
    "241669805", "821670801", "241670901", "241671402", "241671901",
    "821775501", "821777301", "241777801", "241777901", "241778602",
]

HEADER = [
    "job_id", "organization_name", "job_title", "Job_Category",
    "hire_num", "education", "politics", "jiceng_work_year",
]

csv_path = f"/app/beijing_{date.today().strftime('%Y%m%d')}.csv"
with open(csv_path, "w", newline="", encoding="utf-8") as f:
    writer = csv.writer(f)
    writer.writerow(HEADER)
    for job_id in JOB_IDS:
        writer.writerow([job_id] + [None] * (len(HEADER) - 1))

print(f"oracle 已写入 {len(JOB_IDS)} 个 job_id 到 {csv_path}")
PY
