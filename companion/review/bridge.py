"""Native review adapters derived from Agent Hub's adapters.py and provider_exec.py.

One isolated, short-lived client per operation. Only provider thread identifiers
survive the client. No Hub server, login files, database or conversation imports.
"""
import json
import os
import queue
import re
import resource
import shutil
import subprocess
import sys
import threading
from pathlib import Path


class Problem(Exception):
    pass


def binary(name):
    path = shutil.which(name) or str(Path.home() / ".local/bin" / name)
    if not os.access(path, os.X_OK):
        raise Problem(name + " 실행 파일을 찾을 수 없습니다.")
    return path


def send(out, value):
    out.write(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n")
    out.flush()


class RPC:
    """Adapt the Hub's JSON-RPC demultiplexer to a single bounded owner."""
    def __init__(self, argv, cwd):
        self.proc = subprocess.Popen(argv, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, text=True, encoding="utf-8")
        self.inbox = queue.Queue(maxsize=128)
        self.seq = 0
        self.native = None
        self.turn = None
        self.answers = {}
        self.chunks = []
        self.total = 0
        self.completed = {}
        self.reader = threading.Thread(target=self.read, daemon=True)
        self.reader.start()

    def read(self):
        try:
            while True:
                line = self.proc.stdout.readline(8 * 1024 * 1024)
                if not line or not line.endswith("\n"):
                    break
                self.inbox.put(json.loads(line))
        except (OSError, ValueError):
            pass
        finally:
            self.inbox.put(None)

    def write(self, **params):
        send(self.proc.stdin, dict(jsonrpc="2.0", **params))

    def step(self):
        msg = self.inbox.get()
        if not isinstance(msg, dict):
            raise Problem("제공자 연결이 종료됐습니다. 로그인 및 CLI 버전을 확인하세요.")
        if "method" not in msg:
            return msg
        method, params = msg["method"], msg.get("params", {})
        if "id" in msg:
            # Reject elevation and persistent grants. Never approve on the user's behalf.
            if method == "session/request_permission":
                self.write(id=msg["id"], result={"outcome": {"outcome": "cancelled"}})
            elif method in ("item/commandExecution/requestApproval", "item/fileChange/requestApproval"):
                self.write(id=msg["id"], result={"decision": "decline"})
            elif method == "item/permissions/requestApproval":
                self.write(id=msg["id"], result={"permissions": {}, "scope": "turn"})
            else:
                self.write(id=msg["id"], error={"code": -32601, "message": "Unsupported client method"})
        elif self.native and params.get("threadId") == self.native:
            if method == "turn/completed":
                turn = params["turn"]
                self.completed[turn["id"]] = turn["status"]
            if method == "item/completed":
                item = params["item"]
                if item.get("type") == "agentMessage" and item.get("phase") != "commentary":
                    self.answers[params.get("turnId")] = str(item.get("text") or "").strip()
        elif self.native and method == "session/update" and params.get("sessionId") == self.native:
            update = params.get("update", {})
            if update.get("sessionUpdate") == "agent_message_chunk":
                text = update.get("content", {}).get("text", "")
                self.total += len(text)
                if self.total > 65536:
                    raise Problem("응답이 너무 깁니다. 검증 범위를 줄여 주세요.")
                self.chunks.append(text)
            if update.get("sessionUpdate") == "tool_call":
                self.chunks.clear()
        return {}

    def call(self, method, **params):
        self.seq += 1
        self.write(id=self.seq, method=method, params=params)
        while True:
            msg = self.step()
            if msg.get("id") == self.seq:
                if "error" in msg:
                    raise Problem(method + " 요청이 거절되었습니다. 로그인, 모델, 권한 및 대화 상태를 확인하세요.")
                return msg.get("result") or {}

    def close(self):
        self.proc.stdin.close()
        try:
            self.proc.wait(timeout=1)
        except subprocess.TimeoutExpired:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
        self.proc.stdout.close()


def agy_catalog():
    out = subprocess.run([binary("agy"), "models"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, timeout=20, check=True, text=True)
    options = {}
    for line in out.stdout.splitlines():
        ident, _, title = line.partition("\t")
        if not re.fullmatch(r"[\w./:-]{1,160}", ident) or not title:
            continue
        match = re.fullmatch(r"(.+)-(none|low|medium|high|xhigh|max)", ident)
        key, level = match.groups() if match else (ident, "")
        entry = options.setdefault(key, {"id": key, "title": re.sub(
            r" \((none|low|medium|high|xhigh|max)\)$", "", title, flags=re.I), "levels": {}})
        entry["levels"][level] = ident
    if not options:
        raise Problem("Antigravity 모델 목록을 확인할 수 없습니다.")
    return list(options.values())


def codex_catalog(rpc):
    rows, cursor = [], None
    for _ in range(10):
        page = rpc.call("model/list", limit=100, includeHidden=False, **({"cursor": cursor} if cursor else {}))
        for model in page.get("data", []):
            ident = model["model"]
            levels = {r["reasoningEffort"]: ident for r in model.get("supportedReasoningEfforts", [])}
            rows.append({"id": ident, "title": model.get("displayName") or ident, "levels": levels or {"": ident}})
        cursor = page.get("nextCursor")
        if not cursor:
            return rows
    raise Problem("Codex 모델 목록을 모두 확인하지 못했습니다.")


def selected(rows, cfg):
    for row in rows:
        if row["id"] == cfg["model"] and cfg["effort"] in row["levels"]:
            return row["levels"][cfg["effort"]]
    raise Problem("지원되는 모델과 추론 강도를 다시 선택하세요.")


def codex(rpc, task, notice):
    rpc.call("initialize", clientInfo={"name": "dsh_review", "title": "DSH Review", "version": "1.0.0"})
    rpc.write(method="initialized", params={})
    rows = codex_catalog(rpc)
    if task["action"] == "models":
        return {"models": rows}
    cfg = task["settings"]
    model = selected(rows, cfg)
    account = rpc.call("account/read", refreshToken=False).get("account") or {}
    if account.get("type") not in ("chatgpt", "chatgptAuthTokens"):
        raise Problem("Codex에서 ChatGPT 구독 계정으로 로그인하세요.")
    write = cfg["permission"] == "workspace" and cfg["role"] == "implement"
    cwd = task["cwd"]
    policy = {"type": "readOnly", "networkAccess": False}
    if write:
        policy = {"type": "workspaceWrite", "writableRoots": [cwd], "networkAccess": False,
                  "excludeSlashTmp": True, "excludeTmpdirEnvVar": True}
    options = dict(cwd=cwd, model=model, approvalPolicy="never", sandbox="workspace-write" if write else "read-only")
    previous = task.get("native")
    if previous:
        info = rpc.call("thread/resume", threadId=previous, excludeTurns=True, **options)
    else:
        info = rpc.call("thread/start", ephemeral=False, **options)
    rpc.native = info["thread"]["id"]
    if previous and previous != rpc.native:
        raise Problem("Codex 대화 ID가 변경되어 요청을 중단했습니다.")
    notice(rpc.native)
    turn = rpc.call("turn/start", threadId=rpc.native, cwd=cwd, model=model, approvalPolicy="never",
                    sandboxPolicy=policy, input=[{"type": "text", "text": task["prompt"], "text_elements": []}],
                    **({"effort": cfg["effort"]} if cfg["effort"] else {}))
    rpc.turn = turn["turn"]["id"]
    while rpc.turn not in rpc.completed:
        rpc.step()
    if rpc.completed[rpc.turn] != "completed":
        raise Problem("Codex가 작업을 완료하지 못했습니다. 사용량과 권한을 확인하세요.")
    return {"text": rpc.answers.get(rpc.turn, "")}


def antigravity(rpc, task, model, notice):
    caps = rpc.call("initialize", protocolVersion=1,
                    clientCapabilities={"fs": {"readTextFile": False, "writeTextFile": False}, "terminal": False},
                    clientInfo={"name": "dsh-review", "version": "1.0.0"})
    prev = task.get("native")
    if prev:
        if not caps.get("agentCapabilities", {}).get("loadSession"):
            raise Problem("이 Antigravity 버전에서는 저장한 세션을 다시 열 수 없습니다.")
        info = rpc.call("session/load", sessionId=prev, cwd=task["cwd"], mcpServers=[])
        native = prev
    else:
        info = rpc.call("session/new", cwd=task["cwd"], mcpServers=[])
        native = info["sessionId"]
    notice(native)
    cfg = task["settings"]
    write = cfg["permission"] == "workspace" and cfg["role"] == "implement"
    modes = {m["id"] for m in (info.get("modes") or {}).get("availableModes", [])}
    mode = "accept-edits" if write else ("plan" if "plan" in modes else "default")
    if modes and mode not in modes:
        raise Problem("이 Antigravity 버전에서 선택한 권한을 사용할 수 없습니다.")
    rpc.call("session/set_mode", sessionId=native, modeId=mode)
    rpc.call("session/set_model", sessionId=native, modelId=model)
    # Ignore all replay and configuration traffic preceding the new prompt.
    rpc.native = native
    result = rpc.call("session/prompt", sessionId=native, prompt=[{"type": "text", "text": task["prompt"]}])
    if result.get("stopReason") != "end_turn":
        raise Problem("Antigravity가 최종 응답을 완료하지 못했습니다.")
    return {"text": "".join(rpc.chunks).strip()}


def run(task, notice):
    # Agent Hub's descriptor headroom applies only to this helper and its own child.
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    resource.setrlimit(resource.RLIMIT_NOFILE, (max(soft, 4096 if hard == resource.RLIM_INFINITY else min(4096, hard)), hard))
    cwd = os.path.realpath(task["cwd"])
    if not os.path.isdir(cwd):
        raise Problem("작업 공간 경로가 유효하지 않습니다.")
    task["cwd"] = cwd
    if task["provider"] == "codex":
        cmd = [binary("codex"), "app-server"]
    else:
        rows = agy_catalog()
        if task["action"] == "models":
            return {"models": rows}
        model = selected(rows, task["settings"])
        cmd = [binary("agy"), "acp", "--sandbox", "--disable-telemetry"]
        cfg = task["settings"]
        if cfg["permission"] != "workspace" or cfg["role"] != "implement":
            # ACP plan mode alone cannot enforce filesystem restrictions.
            if not os.path.exists("/usr/bin/sandbox-exec"):
                raise Problem("Mac 작업 공간 쓰기 방지 기능을 사용할 수 없습니다.")
            cmd = ["/usr/bin/sandbox-exec", "-D", "ROOT=" + cwd, "-p",
                   '(version 1)(allow default)(deny file-write* (subpath (param "ROOT")))', *cmd]
    rpc = RPC(cmd, cwd)
    try:
        if task["provider"] == "codex":
            reply = codex(rpc, task, notice)
        else:
            reply = antigravity(rpc, task, model, notice)
        if "text" in reply and not (0 < len(reply["text"].strip()) <= 65536):
            raise Problem("유효한 최종 응답을 받지 못했습니다.")
        return reply
    finally:
        rpc.close()


def main():
    task = json.loads(sys.stdin.readline())
    try:
        result = run(task, lambda native: send(sys.stdout, {"native": native}))
        send(sys.stdout, result)
    except Problem as exc:
        send(sys.stdout, {"error": str(exc)})
    except Exception:
        send(sys.stdout, {"error": "제공자 통신에 실패했습니다. CLI 설치와 로그인 상태를 확인하세요."})


if __name__ == "__main__":
    main()
