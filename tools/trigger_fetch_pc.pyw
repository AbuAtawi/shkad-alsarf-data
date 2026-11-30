# احتياط من الحاسبة: يطلب من GitHub يسحب الأسعار إذا آخر سحب صار قبل أكثر من 12 دقيقة.
# GitHub هو اللي يسحب (التليگرام مسدود بالعراق، فالحاسبة ما تقرا القناة نفسها).
# يشتغل من «جدولة المهام» كل 15 دقيقة بدون نافذة (pythonw). السجل: logs/trigger.log
import datetime as dt
import json
import pathlib
import subprocess

GH = r"C:\Program Files\GitHub CLI\gh.exe"
REPO = "AbuAtawi/shkad-alsarf-data"
WORKFLOW = "fetch.yml"
MIN_GAP = dt.timedelta(minutes=12)
LOG = pathlib.Path(__file__).resolve().parent.parent / "logs" / "trigger.log"
NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW


def log(msg: str) -> None:
    LOG.parent.mkdir(exist_ok=True)
    lines = LOG.read_text(encoding="utf-8").splitlines()[-300:] if LOG.exists() else []
    lines.append(f"{dt.datetime.now():%Y-%m-%d %H:%M} {msg}")
    LOG.write_text("\n".join(lines) + "\n", encoding="utf-8")


def gh(*args: str) -> str:
    r = subprocess.run([GH, *args], capture_output=True, text=True, timeout=60, creationflags=NO_WINDOW)
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout).strip()[:200])
    return r.stdout


def main() -> None:
    runs = json.loads(gh("run", "list", "-R", REPO, "-w", WORKFLOW, "-L", "1", "--json", "createdAt,status"))
    if runs:
        last = dt.datetime.fromisoformat(runs[0]["createdAt"].replace("Z", "+00:00"))
        age = dt.datetime.now(dt.timezone.utc) - last
        if age < MIN_GAP or runs[0]["status"] in ("queued", "in_progress"):
            log(f"skip: last run {int(age.total_seconds() // 60)} min ago ({runs[0]['status']})")
            return
    gh("workflow", "run", WORKFLOW, "-R", REPO)
    log("triggered fetch")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001 — مهمة خلفية: نسجّل ونطلع
        log(f"error: {e}")
