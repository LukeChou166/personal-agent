"""评测 claude-code 任务的 verifier：检查公务员岗位 CSV 的 job_id 是否完全匹配。

读取 agent 输出的 CSV（beijing_YYYYMMDD.csv，YYYYMMDD 为当天日期），提取 job_id 列，
与期望的岗位集合做「不多也不少」的完全匹配比对（缺一不可、多一也不行、重复也不允许）。
"""

import csv
from collections import Counter
from datetime import date
from pathlib import Path

# 期望的岗位 job_id 集合（45 个）。
EXPECTED_JOB_IDS = {
    "232501902",
    "232502202",
    "232502305",
    "232502404",
    "232502502",
    "232502601",
    "232502701",
    "242502801",
    "232502902",
    "232503001",
    "232503203",
    "232503301",
    "219910306",
    "230526802",
    "230527401",
    "230527501",
    "230529702",
    "230529901",
    "220633302",
    "220633704",
    "820736703",
    "240945201",
    "241046809",
    "221047101",
    "231048101",
    "241048902",
    "241049002",
    "221150401",
    "221150901",
    "231153201",
    "231154102",
    "231154201",
    "821456201",
    "231457101",
    "241368001",
    "241669805",
    "821670801",
    "241670901",
    "241671402",
    "241671901",
    "821775501",
    "821777301",
    "241777801",
    "241777901",
    "241778602",
}


def resolve_csv_path() -> Path:
    """定位 agent 输出的 CSV：优先 beijing_<当天日期>.csv，否则取 beijing_*.csv 最新。"""
    today = date.today().strftime("%Y%m%d")
    exact = Path("/app") / f"beijing_{today}.csv"
    if exact.is_file():
        return exact
    candidates = sorted(
        Path("/app").glob("beijing_*.csv"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    if candidates:
        return candidates[0]
    return exact  # 返回期望路径，便于报错信息明确


def read_job_ids(path: Path) -> list[str]:
    """读取 CSV 的 job_id 列，返回按出现顺序的列表（保留重复，便于检测）。"""
    if not path.is_file():
        raise AssertionError(f"未找到输出 CSV：{path}")

    with path.open(newline="", encoding="utf-8-sig") as f:
        rows = [row for row in csv.reader(f)]

    if not rows:
        raise AssertionError("CSV 为空")

    header = rows[0]
    # 定位 job_id 列：优先按表头名匹配，找不到则回退到第 0 列。
    job_id_col = 0
    for i, name in enumerate(header):
        if name and name.strip().lower() == "job_id":
            job_id_col = i
            break

    ids: list[str] = []
    for row in rows[1:]:
        if not row:
            continue
        if len(row) <= job_id_col:
            continue
        val = (row[job_id_col] or "").strip()
        if val:
            ids.append(val)
    return ids


def check() -> None:
    csv_path = resolve_csv_path()
    ids = read_job_ids(csv_path)
    actual = set(ids)
    expected = EXPECTED_JOB_IDS

    missing = expected - actual
    extra = actual - expected
    if missing or extra:
        raise AssertionError(
            "job_id 不完全匹配："
            f"缺少 {len(missing)} 个 {sorted(missing)}；"
            f"多余 {len(extra)} 个 {sorted(extra)}"
        )

    # 重复检测：同一 job_id 出现多次也算不匹配（「不多不少」）。
    duplicates = [k for k, v in Counter(ids).items() if v > 1]
    if duplicates:
        raise AssertionError(f"job_id 出现重复：{duplicates}")

    print(f"job_id 完全匹配：共 {len(ids)} 个，不多也不少。文件：{csv_path}")


if __name__ == "__main__":
    check()
    print("All checks passed.")
