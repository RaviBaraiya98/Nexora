import csv, json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
qpath = ROOT / "data" / "question_knowledge.csv"
apath = ROOT / "data" / "synthetic_answer_evaluations.csv"
manifest_path = ROOT / "docs" / "question_split_manifest.json"
with qpath.open(encoding="utf-8-sig", newline="") as f:
    qs = list(csv.DictReader(f))
with apath.open(encoding="utf-8-sig", newline="") as f:
    ans = list(csv.DictReader(f))
with manifest_path.open(encoding="utf-8") as f:
    manifest = json.load(f)
assert isinstance(manifest, dict), "Frozen split manifest must be a JSON object"
assert qs and ans, "Dataset files must not be empty"
qids = [q["question_id"] for q in qs]
assert len(qids) == len(set(qids)), "Duplicate question_id"
rids = [a["response_id"] for a in ans]
assert len(rids) == len(set(rids)), "Duplicate response_id"
qset = set(qids)
assert all(a["question_id"] in qset for a in ans), "Answer references unknown question"
assert all(a["is_synthetic"] == "True" for a in ans), "Synthetic provenance flag missing"
assert all(a["label_origin"] == "synthetic_rule_assigned" for a in ans), "Label provenance missing"
score_fields = ["technical_correctness","concept_coverage","completeness","question_relevance","answer_structure","clarity","overall_score"]
for a in ans:
    for field in score_fields:
        value = float(a[field])
        assert 0 <= value <= 100, f"Out-of-range {field}: {value}"
splits = {}
for a in ans:
    splits.setdefault(a["question_id"], set()).add(a["split"])
assert all(len(v) == 1 for v in splits.values()), "Question leakage across splits"
assert set(splits) == qset, "Some questions have no answer records"
expected_question_ids = manifest.get("question_ids")
assert isinstance(expected_question_ids, dict), "Frozen split manifest is invalid"
assert set(expected_question_ids) == {"train", "validation", "test"}, "Manifest splits are invalid"
for split, question_ids in expected_question_ids.items():
    assert isinstance(question_ids, list), f"Manifest IDs for {split} must be a list"
    assert len(question_ids) == len(set(question_ids)), f"Duplicate IDs in manifest split {split}"
    actual_ids = {a["question_id"] for a in ans if a["split"] == split}
    assert actual_ids == set(question_ids), f"Question IDs differ from frozen {split} split manifest"
print(json.dumps({"questions":len(qs),"answers":len(ans),"question_split_counts":{
    s:len({a["question_id"] for a in ans if a["split"]==s}) for s in ("train","validation","test")
},"validation":"PASS"}, indent=2))
