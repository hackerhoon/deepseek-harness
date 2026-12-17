"""No accounts or production conversation data are used in these adapter tests."""
import queue
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from companion.review import bridge as b


class Wire(b.RPC):
    def __init__(self, packets):
        self.native = self.turn = None
        self.inbox = queue.Queue()
        self.seq = self.total = 0
        self.sent, self.chunks = [], []
        self.completed, self.answers = {}, {}
        for packet in packets:
            self.inbox.put(packet)
        self.inbox.put(None)

    def write(self, **packet):
        self.sent.append(packet)


def reply(num, **fields):
    return {"id": num, "result": fields}


def agy_chunk(text):
    return {"method": "session/update", "params": {"sessionId": "A", "update": {
        "sessionUpdate": "agent_message_chunk", "content": {"text": text}}}}


class ReviewTest(unittest.TestCase):
    def test_model_levels(self):
        listing = "sample-high\tSample (High)\nsample-low\tSample (Low)\nother\tOther\n"
        with patch.object(b, "binary", return_value="agy"), patch.object(
                b.subprocess, "run", return_value=SimpleNamespace(stdout=listing)):
            rows = b.agy_catalog()
        self.assertEqual(2, len(rows))
        self.assertEqual("sample-low", b.selected(rows, {"model": "sample", "effort": "low"}))
        with self.assertRaises(b.Problem):
            b.selected(rows, {"model": "sample", "effort": "max"})

    def test_codex_resume_uses_only_final_message_for_current_turn(self):
        def item(text, phase, turn="T"):
            return {"method": "item/completed", "params": {"threadId": "C", "turnId": turn,
                "item": {"type": "agentMessage", "phase": phase, "text": text}}}
        wire = Wire([
            reply(1), reply(2, data=[{"model": "sample", "supportedReasoningEfforts": [{"reasoningEffort": "high"}]}]),
            reply(3, account={"type": "chatgpt"}), reply(4, thread={"id": "C"}),
            item("earlier", "final_answer", "old"), item("preamble", "commentary"), reply(5, turn={"id": "T"}),
            item("final", "final_answer"), {"method": "turn/completed", "params": {
                "threadId": "C", "turn": {"id": "T", "status": "completed"}}},
        ])
        cfg = {"model": "sample", "effort": "high", "role": "review", "permission": "read"}
        result = b.codex(wire, {"action": "start", "settings": cfg, "native": "C", "cwd": ".", "prompt": "test"},
                         lambda value: self.assertEqual(value, "C"))
        self.assertEqual("final", result["text"])
        self.assertEqual("thread/resume", wire.sent[-2]["method"])
        params = wire.sent[-1]["params"]
        self.assertEqual("readOnly", params["sandboxPolicy"]["type"])
        self.assertEqual("high", params["effort"])

    def test_acyclic_approval_and_replay(self):
        wire = Wire([reply(1, agentCapabilities={"loadSession": True}), agy_chunk("history"), reply(2),
                     reply(3), reply(4), agy_chunk("preface"),
                     {"method": "session/update", "params": {"sessionId":"A","update":{"sessionUpdate":"tool_call"}}},
                     {"id": 81, "method": "session/request_permission"}, agy_chunk("new"), reply(5, stopReason="end_turn")])
        task = {"native": "A", "cwd": ".", "settings": {"role":"review","permission":"read"}, "prompt":"test"}
        result = b.antigravity(wire, task, "sample-high", lambda value: self.assertEqual(value, "A"))
        self.assertEqual("new", result["text"])
        self.assertEqual(wire.sent[1]["method"], "session/load")
        self.assertEqual(wire.sent[-1]["result"]["outcome"]["outcome"], "cancelled")
        self.assertEqual(wire.sent[3]["params"]["modelId"], "sample-high")

    def test_stopped_generation_is_not_success(self):
        wire = Wire([reply(1), reply(2, sessionId="A"), reply(3), reply(4), agy_chunk("hello"), reply(5, stopReason="cancelled")])
        with self.assertRaises(b.Problem):
            b.antigravity(wire, {"cwd": ".", "settings": {"role":"review","permission":"read"},
                                  "prompt":"test"}, "sample-high", lambda _: None)
