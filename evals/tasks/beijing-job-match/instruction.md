# 公务员报考岗位匹配查询
帮我查找 出生日期19950923  北京户口、硕士专业代码 085405
社会工作经验6年的男性硕士文凭，本科计算机科学与技术专业的同学能报考北京的公务员岗位
请使用 WebSearch / WebFetch 等搜索工具联网检索公开招聘信息。
输出:
- csv文件，命名: beijing_YYYYMMDD.csv，YYYYMMDD 为查询当天日期（例如 beijing_20261124.csv 表示 2026-11-24 查询）
- csv文件第一行为表头，共7列，列名job_id: 岗位的id、organization_name: 招聘的单位名称、job_title: 招聘名称,如文字综合岗、政策研究岗、Job_Category: 职位类别，如普通职位、公安机关人民警察职位、hire_num: 招聘人数、education: 学历要求、
politics: 政治面貌、jiceng_work_year: 基层工作年限要求
- 如果查不到相关列，值设为None
