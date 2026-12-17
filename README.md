# DeepSeek Harness 한국어판

Mac에서 하네스를 실행하고 Android와 다른 PC에서 같은 작업을 이어 가세요. DeepSeek Harness 기반의 커뮤니티 배포판입니다. 세션마다 Codex와 Antigravity에 맡길 일과 파일 수정 권한을 따로 정할 수 있습니다.

**[macOS 다운로드](https://github.com/hackerhoon/deepseek-harness/releases/latest/download/DSH-Korea-macOS-arm64.zip)** · **[Android APK](https://github.com/hackerhoon/deepseek-harness/releases/latest/download/DSH-Korea.apk)** · [변경 내역과 SHA-256](https://github.com/hackerhoon/deepseek-harness/releases/latest) · [설치 및 연결 안내](companion/README.ko.md)

| 기기 | 시작 방법 |
| --- | --- |
| Apple Silicon Mac · macOS 14 이상 | ZIP을 풀고 **DSH 한국어.app**을 응용 프로그램에 복사합니다. 임시 서명된 커뮤니티 빌드로 Apple 공증은 받지 않았습니다. 기존 작업이 끝난 뒤에 교체하세요. |
| Android 11 이상 | 공개 APK를 설치하고 Mac의 HTTPS 주소를 입력합니다. Mac의 **설정 → 원격 연결**에서 요청을 확인합니다. 개인용 앱을 쓰고 있다면 그대로 사용하세요. |
| 외부 PC | Mac의 **다른 PC에서 연결**(⌘L) 안내에 따라 같은 Tailscale 네트워크의 브라우저에서 접속합니다. Mac이 켜져 있어야 합니다. |

**대화 → 협업**에서 로그인된 CLI의 모델과 추론 강도를 선택하세요. 한 명에게 구현을 맡기거나 두 모델에 같은 작업을 검증시킬 수 있습니다. 자동 검증과 수정 요청은 처음에는 꺼져 있습니다. 선택한 서비스로 최근 요청과 답변이 전달되며 작업 공간을 읽을 수 있습니다.

- 한국어 인터페이스와 세션별 삭제를 지원합니다. 별도 Google Search MCP 서버를 연결하면 설정에서 검색 상태를 확인할 수 있습니다.
- 배포판에는 모델 가중치, 계정, 서버 주소, 개인 인증서가 포함되지 않습니다. 설치 전 [안전 안내](SAFETY.md)를 확인하세요.
- 아래 원본 개발 문서의 npm 명령은 공식 배포판을 실행합니다. 한국어판을 사용하려면 위 앱이나 [한국어판 소스 빌드 안내](companion/README.ko.md)를 이용하세요.

---

English | [中文](README.zh.md)

DeepSeek Harness (`dsh`) is an open-source agent harness developed by [DeepSeek AI](https://deepseek.com).

It is built on an **everything-is-a-plugin** architecture and powered by [Cordis](https://github.com/cordiverse/cordis), whose design is described in [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512).

Documentation: [https://deepseek-harness.github.io/deepseek-harness/](https://deepseek-harness.github.io/deepseek-harness/)

## Developer preview

DeepSeek Harness is in _developer preview_ and iterating rapidly. **THERE WILL BE COMPATIBILITY-BREAKING CHANGES.**

Review the [safety notice](SAFETY.md) before running the project.

## Run

### Run from `npm`

Install `Node.js`, then run:

```sh
npx @deepseek-ai/dsh web
```

The command starts the Web UI at `http://127.0.0.1:3080` by default and opens it in the default browser for a local launch. An SSH launch only prints the host URL because the SSH client or editor owns the local forwarded address. Pass `--no-open` to run the server without opening a browser. See [Web UI guide](docs/user/guide/index.md).

### Run from source

To run from a repository checkout:

```sh
git clone https://github.com/deepseek-ai/deepseek-harness.git
cd deepseek-harness
pnpm install
pnpm run build
pnpm dsh web
```

`pnpm run build` prepares the repository artifacts. `pnpm dsh web` uses those built artifacts without rebuilding.

## Community and support

- Submit feedback or bug reports through [GitHub Discussions](https://github.com/deepseek-ai/deepseek-harness/discussions).
- Add the [`dsh-plugin`](https://github.com/topics/dsh-plugin) topic to your plugin repository for discoverability.
- Join <a href="https://discord.gg/4MrtZUhpxg">DeepSeek Harness Discord community</a>.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

Start with the [development guide](docs/development.md) and [architecture documentation](docs/architecture.md).

`pnpm run dev:web` builds, serves, and rebuilds client bundles on source edits in one terminal, and `make help` lists the matching Make targets for Web and Desktop; the guide's application commands section owns the full table.

For agents, follow [AGENTS.md](AGENTS.md).

## Citation

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## License

[MIT](LICENSE)

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
