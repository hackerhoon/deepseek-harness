# DSH 한국어

DeepSeek Harness의 커뮤니티 한국어판입니다. Mac이 세션과 모델 연결을 유지하며, Android 앱은 해당 서버에 접속합니다. 개인용과 공개용 앱의 패키지와 서명은 서로 다릅니다.

## 대화별 설정

기존 대화를 열고 응답이 끝나면 입력창 아래에서 권한과 모드를 선택합니다. 모델 이름을 누르면 모델과 추론 강도를 각각 바꿀 수 있습니다. 선택한 값은 다음 요청부터 이 대화에만 적용됩니다. 전체 접근 권한을 부여할 때는 별도 확인이 필요합니다. 새 대화 기본값은 설정에서 변경합니다.

로컬 oMLX 모델을 설정한 Mac에서 앱을 시작하면 대화 모델 목록을 읽습니다. DFlash2 같은 초안 모델은 별도로 선택하지 않습니다. 실제 추론 강도 적용 방식은 모델과 엔진에 따라 다릅니다.

## 대화에 폴더 추가하기

입력창의 **추가 → 폴더 추가**에서 연결된 Mac의 폴더를 고르고 **추가**를 누르세요. 현재 작업 공간은 그대로 유지됩니다. 파일과 폴더를 함께 넣을 수 있으며, 폴더는 경로만 참조합니다. 선택한 폴더의 전체 경로는 메시지를 보낼 때 대화 기록에 남고 선택한 모델 제공자에게 전달될 수 있습니다. 보내기 전에 입력창에서 폴더 표시를 지우면 참조만 사라집니다.

## 자동 컨텍스트 압축 설정

**설정 → 일반 → 세션 환경 → 자동 컨텍스트 압축**에서 컨텍스트가 가득 차기 전에 이전 대화 기록을 자동으로 요약·압축할지 여부와 압축 구간을 선택할 수 있습니다.

- **비율 (%)**: `50%`, `60%`, `70%`, `80%`, `90%` 프리셋이나 `10%–95%` 사이의 직접 입력값으로 현재 모델 컨텍스트 대비 압축 시점을 정합니다.
- **토큰 수**: `32K`, `64K`, `128K`, `200K`, `400K` 프리셋이나 `4,096` 이상의 직접 입력값(예: `150K`, `1M`)으로 절대 토큰 기준을 정합니다. 모델의 컨텍스트 창이 설정값보다 작으면 해당 모델 한도의 95%에서 자동으로 압축합니다.
- 변경 사항은 앱을 재시작하지 않고 다음 단계부터 모든 대화에 즉시 반영됩니다. 자동 압축을 꺼도 `/compact` 명령으로 언제든 수동 압축할 수 있습니다.

## Mac에 설치하기

[최신 릴리즈](https://github.com/hackerhoon/deepseek-harness/releases/latest)에서 `DSH-Korea-macOS-arm64.zip`과 `SHA256SUMS.txt`를 받습니다. macOS 14 이상 Apple Silicon용 임시 서명 빌드입니다. Apple 공증을 받지 않았습니다. 출처와 체크섬을 확인한 후 압축을 풀고 앱을 응용 프로그램에 옮깁니다. 실행 중인 버전이 있다면 **작업이 끝난 뒤에만** 종료하고 교체하세요. Git과 Node.js를 따로 설치할 필요가 없습니다. ⌘U는 배포 페이지를 엽니다. 아래 공식 Git 병합 기능은 소스 기반 개인용 빌드에서 동작합니다.

새 Mac의 첫 실행은 이 기기에서만 접속할 수 있습니다. 모델은 설정에서 별도로 연결합니다. 기존 개인용 설정이 있으면 같은 Mac의 모델과 기기 연결 정보를 유지합니다. macOS 컴퓨터 조작용 별도 네이티브 도우미는 포함되지 않습니다.

## 다른 PC에서 이어가기

1. Mac과 신뢰하는 PC를 같은 Tailscale 네트워크에 연결합니다. 새 Mac은 Tailscale CLI를 설치하고 연결한 상태에서 앱을 시작합니다. **DSH 한국어 → 다른 PC에서 연결**(⌘L)을 누릅니다.
2. **주소 복사**가 보이면 그 주소를 PC 브라우저에서 엽니다. 개인용 인증서를 사용하는 경우 **공개 인증서 보기**로 찾은 `root.crt`만 안전하게 전달합니다. 별도 경로로 지문을 대조하고 직접 관리하는 기기에서만 신뢰하세요. 개인 키나 로그인 링크는 공유하지 마세요.
3. **공유 명령 복사**가 보이면 Mac 터미널에서 `tailscale serve --https=8443 http://127.0.0.1:18743`을 실행합니다. [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)가 표시하는 HTTPS 주소를 PC 또는 공개용 Android 앱에서 엽니다. Tailscale에서 HTTPS 사용 설정이 필요할 수 있습니다. 이 방식은 터미널에서 Control-C를 누르면 공유를 종료합니다.
4. 브라우저에서 페어링을 요청하고 Mac의 **설정 → 원격 연결**에서 코드가 일치하는지 확인한 뒤 승인합니다. 이 기기는 Mac의 작업 공간을 제어할 수 있습니다. 신뢰하는 기기에만 허용하고 사용이 끝나면 같은 설정에서 연결을 해제합니다. 모델과 파일은 Mac에서 실행되고 저장됩니다.

## 세션별 협업

Mac에 사용할 도구의 CLI(`codex` 또는 `agy`)와 Python 3을 준비하고 CLI에 로그인합니다. Mac, Android와 PC의 기존 대화에서 **협업**을 열고 각 제공자의 모델, 지원되는 추론 강도, 역할, 권한, 추가 지시를 선택하고 저장합니다. 모델 목록을 읽어도 검증 요청은 보내지 않습니다.

- 기본은 읽기 전용입니다. 계획, 구현, 검증, 최종 검토를 각각 지정할 수 있습니다. 파일 수정은 구현 역할 한 명을 직접 실행할 때만 허용합니다. 추가 권한 요청은 자동 승인하지 않습니다.
- 최근 사용자 요청과 답변의 텍스트 및 추가 지시가 외부 서비스로 전달됩니다. 해당 서비스가 작업 공간을 읽을 수 있고 구독 사용량이 차감될 수 있습니다. 세션별로 제공자 대화를 이어가며 연결 초기화는 해당 연결만 끊습니다. 외부 제공자의 기록은 별도로 관리하세요.
- 자동 검증을 켜면 답변이 끝난 뒤 선택한 검증 담당에게 순서대로 요청합니다. 자동 피드백까지 켜면 수정 필요 판정만 모아 같은 대화에 한 번 전달합니다. 새 답변이 생기면 이전 결과를 자동 전달하지 않습니다. 두 설정은 기본적으로 꺼져 있습니다.
- 최근 협업 결과 20건은 Mac의 `~/.dsh/reviews`에 보관합니다. 중지 버튼은 해당 협업 요청에만 적용됩니다. 이미 적용한 파일 변경은 남습니다. 오류나 판정 누락은 성공으로 처리하지 않습니다.

## 공개용 Android 앱

[공개용 APK](android/download/DSH-Korea.apk)와 [버전 및 SHA-256](android/download/release.properties)을 제공합니다. Android 11 이상에서 사용합니다. 공개판에는 서버 주소와 개인용 인증서가 없습니다.

1. 직접 관리하는 DSH 서버를 준비합니다. 휴대폰의 시스템이 신뢰하는 HTTPS 인증서가 필요합니다.
2. 앱에 서버 주소만 입력합니다. 로그인 링크, 경로, 계정 정보나 QR 코드를 붙여 넣지 마세요.
3. 서버의 **설정 → 원격 연결**에서 페어링 요청의 코드를 확인하고 승인합니다.
4. 서버 운영자는 같은 서명으로 만든 APK와 버전 파일을 같은 HTTPS 호스트의 `/dsh-android/DSH-Korea.apk`와 `/dsh-android/release.properties`에 제공합니다. 직접 빌드한 공개판은 이 저장소에서 받은 APK와 서명이 다를 수 있습니다. 빌드마다 버전 코드와 표시 버전을 올리고 서명 키를 유지하세요.
5. 사용 중 알림에는 `/dsh-android/events`에서 `text/event-stream`으로 연결 시점의 버전 코드와 변경된 코드만 보내면 됩니다. 예를 들어 코드 4는 `data: 4` 행 뒤에 빈 행을 보냅니다. `mac/android-events.mjs`의 `releaseEvents`에 패키지명 `local.dsh.korea.client`를 전달해 이 경로에 연결할 수 있습니다. 이벤트를 제공하지 않는 서버에서는 시작 시 확인과 수동 확인을 사용합니다.

## 개인용 빌드

Mac에는 Xcode 명령줄 도구, Homebrew의 OpenSSL 3, Python 3, OpenJDK 21, Node.js 24와 저장소에서 지정한 pnpm을 준비합니다. Android SDK 플랫폼 36과 빌드 도구 36.0.0을 설치합니다. Tailscale CLI는 `/usr/local/bin/tailscale`에 있어야 합니다. 빌드 스크립트는 Apple Silicon과 Homebrew 기본 경로를 기준으로 작성했습니다.

저장소를 `~/deepseek-harness`에 둡니다. Mac에서 Tailscale을 연결한 다음 저장소 루트에서 실행합니다.

```sh
pnpm install --frozen-lockfile
pnpm run build:artifacts
bash companion/mac/build.sh
bash companion/android/build.sh
```

- `bash companion/mac/build.sh`는 기본으로 `/Applications/DSH 한국어.app`을 직접 설치하거나 기존 앱을 제자리에서 원자적으로 업데이트합니다(별도 폴더에 새 앱을 만들지 않습니다). 실행기는 위 저장소에서 서버를 시작합니다. 저장소와 빌드 결과를 유지하세요. 개인 설정과 서명 자료는 `~/Library/Application Support/DSH Korea`에 있고 대화는 `~/.dsh`에 있습니다.
- `bash companion/android/build.sh`는 최초 실행 시 개인용 앱(`local.dsh.korea`)을 빌드하고, 이후 다시 실행하거나 `--update`를 주면 기존 서명 키(`signing.p12`)와 패키지를 검증한 뒤 버전 코드와 표시 버전을 자동으로 올려 제자리 업데이트용 APK를 배포합니다. 공개용(`--public`)은 `local.dsh.korea.client` 패키지와 `DSH 한국어 (공개)` 이름으로 분리되어 개인용 앱과 혼동되지 않습니다.
- 위 개인 설정 폴더의 `local.json`에 `model`로 로컬 oMLX 모델 ID를 지정합니다. `modelName`은 화면에 표시할 이름입니다. 제공자 설정은 로컬 포트 8000을 사용합니다.
- Google Search를 사용하려면 `googleDirectory`에 별도로 설치한 호환 MCP 플러그인의 디렉터리를 지정합니다. 이 디렉터리에는 `.venv/bin/python`과 `server.py`가 있어야 하며 서버가 `gemini_web_search`를 제공해야 합니다. 이 저장소에는 검색 연결 코드만 포함됩니다. 검색을 사용하면 쿼리가 Google로 전송되며 해당 계정의 한도와 요금이 적용됩니다.
- **플러그인 → Google Search**에서 실제 연결과 기본 검색 제공자를 확인할 수 있습니다. 개별 세션은 행의 휴지통 또는 대화 상단의 **세션 삭제**로 삭제합니다. 진행 중인 세션은 보호하고 로그는 `~/.dsh/sessions/.trash/`로 옮깁니다. 작업 공간 파일은 유지합니다.
- Mac과 휴대폰을 같은 Tailscale 네트워크에 연결합니다. Mac 앱에서 ⌘P로 설치 링크를 열고 개인용 APK를 설치한 뒤 앱에서 페어링합니다. 원격 연결 메뉴의 로그인 QR은 브라우저용입니다. Mac은 Tailscale 주소에서 대화용 18743, 첫 APK 배포용 18744, HTTPS 업데이트용 18745, 업데이트 이벤트용 18746 포트를 사용합니다.
- 개인용 APK에는 Mac의 주소와 전용 신뢰 인증서가 들어 있습니다. 공개 저장소에는 `bash companion/android/build.sh --public`이 만든 `$OUT/public` 안의 APK와 버전 파일만 배포하세요. 서명 키와 개인 설정은 공유하지 마세요.

## 도구 호출 JSON 오류 자동 복구

이 소스 버전에는 oMLX 자동 복구 모듈이 기본 내장되어 있습니다. 로컬 oMLX 모델이 설정된 Mac에서 한국어판 서버를 실행하면 별도의 토글이나 초안/일반 작업 전환 없이 모든 대화와 프로젝트에서 도구 호출 JSON 오류 자동 복구가 자동으로 동작합니다.

- oMLX가 잘못되거나 불완전한 도구 JSON을 보고한 경우, 실행 전에 실패한 단계의 응답만 다시 요청합니다. 재시도 요청 끝에는 JSON 따옴표 이스케이프 교정 힌트를 일시적으로 덧붙여(세션 기록에는 저장하지 않음) 같은 실수 반복을 줄입니다.
- 현재 단계에서 이미 답변이나 도구 호출이 전달됐거나 상태가 불확실하면 중단합니다. 복구 응답이 같은 턴에서 이미 처리한 도구 호출과 중복되어도 실행 전에 중단합니다.
- 기본 재시도 한도는 5회이며 `/recovery retries 0~5`로 대화별 한도를 조정하거나 `/recovery retries default`로 기본값을 복원할 수 있습니다. `/recovery status`로 현재 한도를 확인합니다.

텍스트 초안만 따로 만들고 싶을 때는 `/draft` 명령을 직접 사용할 수 있습니다.

```text
/draft code Python으로 섭씨를 화씨로 바꾸는 함수와 예제를 작성해 줘
/draft doc 도서관 독서 모임 일정을 알리는 안내문을 작성해 줘
```

`코드`와 `문서`도 사용할 수 있습니다. `korea.patch.yml`의 `korea-draft`에서 기본 재시도 수(`retries`, 0–5), 전체 제한 시간(`deadlineMs`, 기본 180000), 매회 최대 출력 토큰(`maxTokens`, 기본 4096)을 정합니다.

## Android 업데이트

앱을 열 때 확인하며 사용 중에는 새 배포 이벤트를 수신합니다. 백그라운드에서는 이벤트 연결을 닫습니다. 새 APK는 패키지, 버전, 크기, SHA-256 및 설치된 앱의 서명이 일치하는지 확인한 뒤 상단에 안내합니다. 설치 시 앱이 닫힐 수 있으므로 작업을 저장한 뒤 직접 업데이트를 누르세요. **더보기 → 설정 → 일반 → Android 앱 업데이트 → 업데이트 확인**에서 자동 확인과 다운로드를 끄거나 **지금 확인**을 누를 수 있습니다. 구버전에서 이 메뉴가 보이지 않으면 설치용 APK로 한 번 업데이트하세요.

## 공식 Git 및 기존 앱 제자리 업데이트

[공식 저장소의 master 브랜치](https://github.com/deepseek-ai/deepseek-harness/tree/master)와 로컬 Mac/Android 실행기 변경 사항을 앱 시작 시 하루 한 번 확인합니다. **DSH 한국어 → 업데이트 확인** 또는 ⌘U로 언제든 확인할 수 있습니다.

1. 변경 내역을 확인한 뒤 **검증하고 업데이트**를 누릅니다.
2. 공식 Git에 새 커밋이 있으면 별도 폴더에 코드를 받아 `overlay-files.txt`에 명시한 한국어판 변경을 병합하고, 의존성 설치·빌드·테스트를 모두 통과한 경우에만 적용 대상으로 선택합니다. 충돌이나 실패가 있으면 기존 버전이 유지됩니다. 적용 후에는 현재 버전과 직전 롤백용 버전만 남기고 오래된 버전 폴더는 자동 정리합니다.
3. Mac 실행기(`companion/mac/main.swift`, `build.sh`)나 Android 앱 소스가 바뀌었으면 새 앱을 따로 설치하지 않고 기존 `/Applications/DSH 한국어.app`을 제자리에서 교체하고, 기존 서명(`local.dsh.korea`) 그대로 버전만 올린 Android 업데이트 APK를 자동 배포합니다.
4. 완료 창에서 **지금 재시작**을 누르거나 작업을 마친 뒤 앱을 다시 열면 기존 앱 그대로 새 버전이 적용됩니다. Android에서는 앱을 열면 상단 업데이트 알림에서 기존 앱을 삭제하지 않고 제자리 업데이트할 수 있습니다.
5. 적용한 코드 버전을 되돌리려면 **이전 버전으로 돌아가기**를 누르고 앱을 다시 엽니다. 이 동작은 코드 버전만 바꾸며 데이터 복구 기능은 없습니다.

## 작업 중 업데이트

Mac에서 창을 닫으면 서버는 계속 실행됩니다. 앱 전체를 종료하면 진행 중인 작업이나 원격 연결이 끊길 수 있습니다. 업데이트는 별도 폴더에 준비되며 실행 중인 서버는 그대로 둡니다. Git에 커밋을 올리는 것만으로 Android APK가 자동 발행되지는 않습니다.

## 검증

저장소 루트에서 다음 명령으로 격리된 버전 선택, 충돌, 복귀, 알림 및 APK 검증을 시험할 수 있습니다.

```sh
python3 -B -m unittest companion.tests.test_update companion.tests.test_in_place_builds
node --test companion/tests/draft.test.mjs companion/tests/draft-web.test.mjs companion/tests/tool-recovery.test.mjs companion/tests/recovery-ui.test.mjs
node --test companion/tests/android-events.test.mjs
classes="$(mktemp -d)"
javac -d "$classes" companion/android/Release.java companion/android/ReleaseEvents.java companion/tests/ReleaseTest.java
java -ea -cp "$classes" local.dsh.korea.ReleaseTest companion/android/download/release.properties companion/android/download/DSH-Korea.apk local.dsh.korea.client
```
