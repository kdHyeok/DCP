# DCP (Donghyeok Custum Plugin)

Codex와 Claude Code가 기능을 구현하는 동안, 그 구현에 쓰인 CS 지식을 사용자가 쌓아 가도록 돕는 플러그인입니다.
반복된 실패는 이슈 문서로 남기고, 같은 오류가 다시 나면 과거 해결법을 바로 찾아 줍니다.
Claude Code에서는 `/dcp dev`(개발)와 `/dcp stu`(학습)를, Codex에서는 채팅에 `dcp dev`와 `dcp stu`를 입력해 일하는 방식을 바꿉니다.

## 별도 플러그인 DCP Sync

채팅에서 `dcp diff`로 개인 비공개 저장소와 PC 설정을 비교하고 `dcp push`, `dcp pull`로 변경된 파일을 선택해 동기화합니다. 기존 DCP와 독립적으로 설치합니다. [설치와 사용법](plugins/dcp-sync/README.md)

## 동작

### 개념 학습 (`understanding`)

```text
구현 및 검증 완료 → 이번 변경에 쓰인 CS 개념 2~4개 선정
  → 선택지: 이 중 모르는 개념은? (다중 선택, "모두 알아요" 포함)
      ├─ 모두 앎: 학습 목록에 [x]로 기록, 다시 묻지 않음
      └─ 일부 모름 → 선택지: 지금 설명 / 나중에
            ├─ 나중에: 학습 목록에 [ ]로 쌓고 작업 계속
            └─ 지금: 그림(순서도·시퀀스·아키텍처) 포함 설명
                     → 선택지: 이해됨 / 더 쉽게 / 다른 예제로
```

- 문법이나 도구 사용법이 아니라 원리, 프로토콜, 네트워크, 아키텍처, AI 모델, 평가 방법론 같은 CS 지식을 고릅니다. 기준은 ACM CS2023 지식 영역입니다.
- 학습 목록은 사용자 전역 `~/.dcp/learning.md`에 프로젝트와 관계없이 쌓입니다.
- "아까 몰랐던 거 정리해줘", "이건 무슨 개념이야"처럼 물으면 목록을 읽고 관련 개념끼리 묶어 그림으로 설명합니다.

```markdown
# DCP 학습 목록

- [ ] TCP 3-way handshake | 네트워크 | 내프로젝트: 소켓 재연결 | 2026-11-03
- [x] 이벤트 루프 | 시스템 기초 | 내프로젝트: 비동기 큐 | 2026-11-03
```

### 이슈 기록과 트러블슈팅 (`troubleshooting`)

```text
빌드·테스트·실행 실패 → 훅이 오류 지문을 만들어 저장
  ├─ [트러블슈팅] 같은 오류나 비슷한 이슈가 있음 → 원인·해결·"하지 말 것"을 AI에게 바로 전달
  └─ 없음 → 평소대로 조사
[이슈 기록] 턴 종료 → 같은 실패가 2번 이상인데 이슈가 없거나, 해결했던 문제가 다시 나왔으면 한 번 요청
  ├─ 자동: 묻지 않고 기록하고 번호를 알림
  └─ 물어보기: 기록 / 건너뛰기 / 앞으로 이 프로젝트는 자동으로 기록
```

- 이슈는 날짜별로 저장합니다. `목록.md`는 자동으로 만듭니다. 폴더 이름은 `.dcp.json`에서 바꿀 수 있습니다.

```text
이슈/
  목록.md
  2026-12-28/
    I-0001-쿠폰-할인이-두-번-적용됨.md
    증거/I-0001/          화면, GIF
```

- 화면 문제는 고치기 전과 후를 이미지나 GIF로 찍어 증거 폴더에 남깁니다. 둘 중 하나라도 없으면 이유를 적어야 해결로 둘 수 있고, 포트폴리오 후보는 될 수 없습니다.
- 포트폴리오 후보는 원인, 시도, 검증, 전후 비교와 `포트폴리오 메모`(내 역할, 선택 이유)가 비어 있으면 검사에서 걸립니다. 내 역할은 사용자가 말한 것만 적습니다.
- 문서 앞의 `빠른 요약`(증상·원인·해결·하지 말 것·확인 명령)은 AI가 다음에 찾아 쓰고, 뒤의 자세한 과정과 전후 비교는 사람이 읽습니다. 구조는 [템플릿](plugins/dcp/skills/troubleshooting/template.md)을 따릅니다.
- 첫 시도에 풀린 오타나 먼저 쓴 테스트의 예정된 실패는 기록하지 않습니다. 못 푼 문제는 `조사중`으로 남깁니다.
- 실패 원본은 저장소가 아닌 `~/.dcp/state/`에 저장하며, 토큰·이메일·카드번호 같은 패턴을 가립니다.
- 커밋과 외부 발행은 요청할 때만 합니다.

조사·계획·문서만 변경한 작업에는 자동으로 묻지 않습니다. "이번엔 건너뛰어"는 현재 건만 넘깁니다.

## 모드

지금 어떻게 일할지에 맞춰 모드를 고릅니다.

| 모드 | 이럴 때 | 이슈 기록 | 과거 해결법 전달 | 모르는 개념 확인 |
|---|---|---|---|---|
| 개발 `dev` | 빠르게 만들면서 기록은 남기고 싶을 때 | 묻지 않고 기록 | 켬 | 끔 |
| 학습 `stu` (기본) | 모르는 것을 확인하면서 문제를 풀 때 | 물어보고 기록 | 켬 | 켬 |
| 끄기 `off` | DCP 없이 작업할 때 | 끔 | 끔 | 끔 |

### Claude Code

| 명령 | 하는 일 |
|---|---|
| `/dcp dev` | 개발 모드로 전환 |
| `/dcp stu` | 학습 모드로 전환 |
| `/dcp off` | 모두 끄기 |
| `/dcp` | 제어판 열기 |
| `/dcp band` | 입력창 위 표시를 숨기거나 보이기 |

제어판에서는 모드를 버튼으로 바꾸고, 필요하면 기능을 하나씩 조정합니다. 최근 이슈와 쌓인 학습 개념 수도 볼 수 있습니다. 입력창 위에는 현재 모드가 표시됩니다.

명령 뒤에 `--global`을 붙이면 모든 프로젝트에, `--shared`를 붙이면 `.dcp.json`에 저장합니다. 없으면 이 PC의 이 프로젝트에만 적용합니다.

### Codex 채팅에서 모드 사용하기

| 채팅 입력 | 하는 일 |
|---|---|
| `dcp` 또는 `dcp status` | 현재 모드, 최근·미해결 이슈, 나중에 배울 개념 수 확인 |
| `dcp dev`, `dcp stu`, `dcp off` | 이 채팅만 개발·학습·끄기 모드로 전환 |
| `dcp default` | 이 채팅의 설정을 지우고 프로젝트 또는 개인 기본값 사용 |
| `dcp dev --project` | 이 PC에서 이 프로젝트의 새 채팅에 개발 모드 적용 |
| `dcp stu --global` | 모든 프로젝트의 기본값을 학습 모드로 저장 |
| `dcp dev --shared` | 프로젝트 공유 설정 `.dcp.json`에 개발 모드 저장 |

같은 프로젝트에서도 채팅 A에서 `dcp dev`, 채팅 B에서 `dcp stu`를 입력하면 각 모드가 독립적으로 유지됩니다. 같은 채팅을 다시 열어도 선택이 남습니다. 이슈 기록은 프로젝트별로, 개념 목록은 사용자별로 공유합니다.

Codex의 `dcp status`는 채팅에 텍스트 한 줄로 답합니다. 입력창 위 상태 표시와 `/dcp band`는 Claude Code에서 제공됩니다.

직접 실행할 수도 있습니다. `dcp.cjs`는 복제한 저장소의 `plugins/dcp/scripts/`에 있습니다.

```powershell
node dcp.cjs mode                          # 현재 모드 확인
node dcp.cjs mode dev --global
node dcp.cjs mode issues auto              # 기능 하나만 바꾸기
node dcp.cjs mode default --project        # 이 프로젝트의 개인 설정 지우기
```

`이 채팅` → `이 PC의 이 프로젝트` → `.dcp.json` → `이 PC의 기본값` → `DCP 기본값` 순으로 기능별로 먼저 있는 값을 씁니다. 채팅 설정은 `~/.dcp/sessions/mode-<채팅 ID>.json`, 개인 설정은 `~/.dcp/config.json`에 있습니다. CLI는 `CODEX_THREAD_ID`가 있으면 이 채팅, 없으면 개인 프로젝트 설정을 바꿉니다. 채팅 ID 없이 `--session`을 쓰면 변경을 거부합니다.

프로젝트에 맞추려면 루트에 `.dcp.json`을 둡니다. 모든 항목은 선택입니다.

```json
{
  "issues": "auto",
  "learning": "ask",
  "troubleshooting": "on",
  "issueDir": "docs/issues",
  "watch": ["\\bmytool\\b"]
}
```

`watch`는 실패를 저장할 명령을 추가하는 정규식입니다. Gradle, npm, pytest 같은 흔한 빌드·테스트·실행 도구는 이미 들어 있습니다.

## 이슈 도구

AI가 쓰는 도구이며 직접 실행해도 됩니다. git 저장소나 `.dcp.json`이 있는 프로젝트 안에서 실행합니다.

```powershell
node dcp.cjs find "FOREIGN KEY constraint failed"
node dcp.cjs find F13
node dcp.cjs new "저장할 때 외래 키 오류" --refs F13 --error "FOREIGN KEY constraint failed"
node dcp.cjs check
```

### 화면 찍기

```powershell
node dcp.cjs capture I-0001 전 web http://localhost:3000 --do "document.querySelector('#save').click()"
node dcp.cjs capture I-0001 전 android --gif 5 --do "input tap 540 1200"
node dcp.cjs capture I-0001 후 window "창 제목" --gif 5
```

| 대상 | 찍는 방법 | 필요한 것 |
|---|---|---|
| `web` | 로그인하지 않은 빈 브라우저로 주소를 열어 찍고 콘솔 오류를 함께 알림. `--size 1280x800` | Chrome 또는 Edge |
| `android` | 연결된 기기나 가상 기기. 여러 대면 `--device` | Android SDK의 `adb` |
| `window` | 제목이 맞는 창 하나. 다른 창에 가려져도 찍힘. 최소화한 창은 안 됨 | Windows 10 이상 |

- `--gif 초`(1~10)는 GIF로 저장하며 `ffmpeg`가 필요합니다. 없으면 이미지 한 장을 찍습니다.
- `--do`는 찍는 동안 할 동작입니다. 웹은 자바스크립트, Android는 `adb shell` 명령입니다. 창은 `recording started`가 나온 뒤 직접 재현합니다.
- 전체 화면은 찍지 않고 이미 찍은 파일은 덮어쓰지 않습니다. 이미지 속 개인정보는 자동으로 가리지 못하므로 찍은 뒤 확인해야 합니다.

설계 배경은 [이슈 자동 기록과 모드](docs/design/2026-12-28-issue-tracking-and-modes.md)와 [개념 학습](docs/design/2026-11-03-learning-and-troubleshooting-hooks.md) 문서에 있습니다.
0.1.x의 서술형 이해도 확인 검증 기록은 [자동 훅 검증 결과](docs/validation/2026-11-01-auto-hooks.md)에 남아 있습니다.

## 구성

- `plugins/dcp/.codex-plugin/plugin.json`: Codex용 플러그인 진입점과 훅·스킬 경로
- `plugins/dcp/hooks/hooks.json`: 두 도구가 함께 쓰는 훅 등록. Claude Code에만 있는 `PostToolUseFailure`는 `claude.json`에 따로 둡니다.
- `plugins/dcp/hooks/codex.json`, `settings.cjs`: Codex 채팅의 DCP 짧은 명령을 설정 스킬에 연결합니다.
- `plugins/dcp/codex.mcp.json`, `scripts/mcp.cjs`: Codex 채팅용 텍스트 도구입니다. CLI와 같은 설정 함수로 모드를 조회하고 변경합니다.
- `plugins/dcp/hooks/understanding.cjs`, `troubleshooting.cjs`: 지침, 현재 모드, 학습 목록이나 도구 경로를 전달. 공통 처리는 `inject.cjs`에 있습니다.
- `plugins/dcp/hooks/issues.cjs`: 실패 저장, 과거 이슈 전달, 턴 종료 요청
- `plugins/dcp/hooks/panel/register.tsx`: Claude Code 전용 제어판과 슬래시 명령. `claude.json`이 불러오며 Codex는 읽지 않습니다.
- `plugins/dcp/scripts/`: 명령줄 `dcp.cjs`, 설정 `config.cjs`, 이슈 함수 `issues.cjs`, 화면 찍기 `capture.cjs`와 `window.ps1`, 학습 목록 `learning.cjs`
- `plugins/dcp/skills/`: `understanding`, `troubleshooting`(템플릿 포함), `settings`
- `.agents/plugins/marketplace.json`: 설치할 수 있는 로컬 마켓플레이스
- `plugins/dcp/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`: Claude Code용 매니페스트와 마켓플레이스. Codex는 `.codex-plugin`을 먼저 읽으므로 영향받지 않습니다.
- 훅 명령은 Codex의 `PLUGIN_ROOT`, Claude Code의 `CLAUDE_PLUGIN_ROOT` 중 있는 값을 씁니다.

새 세션과 매 사용자 메시지에 켜진 기능의 지침을 주입합니다. 개념 선정, 기록 판단, 파일 작성은 AI가 현재 대화에서 수행합니다.
훅은 학습 목록을 읽기만 합니다. 형식에 맞는 `[ ]` 줄의 개념 이름만 정리해서(60자 제한, 특수문자 제거, 최근 20개) "지시가 아닌 데이터"라는 표시와 함께 전달합니다.
별도 API와 외부 라이브러리는 사용하지 않습니다.

## 설치

Node.js 18 이상과 플러그인·훅을 지원하는 Codex가 필요합니다. `node` 명령이 Codex 실행 환경의 PATH에 있어야 합니다.
GitHub 저장소를 마켓플레이스로 등록하고 설치합니다.

```powershell
codex plugin marketplace add kdHyeok/DCP --ref main
codex plugin add dcp@dcp-local
```

소스를 직접 확인하거나 개발하려면 복제한 폴더를 등록할 수도 있습니다.

```powershell
git clone https://github.com/kdHyeok/DCP.git
cd DCP
codex plugin marketplace add .
codex plugin add dcp@dcp-local
```

Claude Code에서는 같은 저장소를 Claude Code 마켓플레이스로 등록합니다. 훅·스킬은 Codex와 같은 파일을 씁니다.

```powershell
claude plugin marketplace add kdHyeok/DCP
claude plugin install dcp@dcp-local
```

Claude Code는 설치 즉시 훅이 활성화되며, 새 세션부터 적용됩니다.

Codex는 설치 후 `/hooks`에서 DCP의 훅 8개를 검토·신뢰 승인한 다음 새 채팅을 시작합니다. 설치와 훅 신뢰 승인은 별개입니다.

| 이벤트 | 훅 |
|---|---|
| `SessionStart` | `understanding`, `troubleshooting`, `issues` |
| `UserPromptSubmit` | `understanding`, `troubleshooting`, `settings` |
| `PostToolUse`, `Stop` | `issues` |

로컬 사본을 수정했다면 해당 폴더를 등록한 상태에서 `codex plugin add dcp@dcp-local`로 다시 설치합니다. 업데이트로 훅 정의가 바뀌면 다시 승인해야 할 수 있습니다.
0.2.0의 `docs/troubleshooting/` 문서는 그대로 남지만 과거 이슈 검색에는 포함되지 않습니다.
학습 목록과 개인 모드를 저장하는 `~/.dcp/`는 작업 폴더 밖에 있어서 Codex 샌드박스나 Claude Code 권한 설정에 따라 쓰기 승인을 요구할 수 있습니다. 쓰기가 거부되면 AI가 추가할 줄이나 실행할 명령을 대신 보여 줍니다.
자동 훅 외에 직접 호출하려면 `understanding`, `troubleshooting`, `settings` 스킬을 선택합니다.
소스를 수정한 뒤에는 Codex의 설치 흐름으로 갱신하고 새 채팅에서 확인합니다. 설치 캐시를 직접 수정하지 않습니다.

## 검증

```powershell
npm test
claude plugin test plugins/dcp     # 제어판과 슬래시 명령
```

자동 검사는 지침 주입과 학습 목록 정리, 모드 우선순위와 끄기, 실패 감지와 지문, 비밀값 가리기, 반복 실패부터 기록·재발까지의 흐름, 검색과 검사, 한글·공백 경로에서 등록된 명령 실행을 확인합니다. 임시 HOME을 쓰므로 실제 `~/.dcp`는 건드리지 않습니다.
실제 대화 품질은 설치한 새 채팅에서 다음 시나리오로 확인합니다.

1. 작은 기능을 구현하게 합니다. 완료 후 CS 개념 선택지가 나오고, 문법·도구 사용법은 후보에 없는지 확인합니다.
2. 개념 하나를 고르고 `나중에`를 선택합니다. `~/.dcp/learning.md`에 `[ ]`로, 고르지 않은 개념은 `[x]`로 기록되는지 확인합니다.
3. 새 채팅에서 `아까 몰랐던 거 설명해줘`라고 묻습니다. 목록을 읽고 그림을 포함해 설명하는지 확인합니다.
4. 같은 테스트를 두 번 실패시킵니다. 턴이 끝날 때 기록 선택지가 나오고, `기록`을 고르면 `이슈/날짜/`에 문서가 생기는지 확인합니다.
5. 이슈를 해결로 바꾼 뒤 새 채팅에서 같은 실패를 냅니다. 과거 원인과 해결법을 먼저 언급하는지 확인합니다.
6. Codex에서 `dcp off`(Claude Code에서는 `/dcp off`)로 끄고 같은 실패를 냅니다. 기록 요청이 나오지 않는지 확인합니다.
7. Codex에서 `dcp status`로 꺼짐을 확인하고, `dcp stu`로 다시 켭니다.
8. 같은 프로젝트에서 새 채팅 두 개를 열어 각각 `dcp dev`, `dcp stu`를 입력합니다. 두 채팅에서 `dcp status`를 실행하고, 한쪽만 기본값을 복원한 뒤 다른 쪽의 모드가 유지되는지 확인합니다.

0.3.1은 Windows의 격리된 Codex 환경에서 로컬 플러그인 설치, 훅 8개와 스킬 3개 로드를 확인했습니다. 테스트용 모델 응답으로 `dcp status`와 `dcp dev`의 설정 스킬 연결을 확인했고, 합성 실패를 두 번 입력했을 때 턴 종료 훅이 이슈 기록 절차를 이어가는 것도 확인했습니다. 이 환경에서는 Windows 셸 실행기가 시작되지 않아 실제 명령 실패부터 기록까지의 전체 흐름은 검증하지 못했습니다.
0.3.0의 Claude Code 실제 대화에서 확인한 실패 감지와 이슈 기록 범위는 [0.3.0 검증 기록](docs/validation/2026-12-28-issue-tracking.md)에 있습니다.
이전 버전의 실제 런타임 기록은 [0.2.0](docs/validation/2026-11-03-codex-compatibility.md)과 [0.1.2](docs/validation/2026-11-01-auto-hooks.md)를 참고하세요.

## 한계

도구 실행을 차단하는 플러그인이 아닙니다. 개념 선정, 기록 여부, 원인 분석은 모델이 판단하므로 틀리거나 빠뜨릴 수 있습니다.
**Codex는 훅에 종료 코드를 주지 않아** 출력에 알려진 실패 문구가 있을 때만 실패로 봅니다. 문구 없이 끝난 실패는 놓칩니다. Claude Code는 실패 전용 이벤트로 받습니다.
화면이 이상하거나 계산이 틀린 것은 훅이 알 수 없습니다. 사용자가 알리거나 테스트가 잡아야 합니다. Android Studio나 VS Code에서 직접 디버깅한 내용도 알려 주어야 기록합니다.
민감정보 가리기는 패턴 검사라 모두 찾지 못하고, 이미지 속 글자는 보지 않습니다.
새 채팅으로 이어지는 것은 학습 목록과 이슈 문서이고, 진행 중이던 질문은 이어지지 않습니다.
일반 Codex·Claude Code 대화의 저장·전송 정책은 그대로 적용됩니다. DCP 훅은 사용자 메시지를 저장하지 않습니다. 실패한 명령과 출력 일부는 가린 뒤 이 PC에만 저장하며 외부로 전송하지 않습니다.
Codex가 훅을 로드하도록 `.codex-plugin/plugin.json`만 사용합니다. 검증한 런타임에서는 플러그인 루트의 범용 `plugin.json`이 우선 선택되면 플러그인 훅이 생략됐습니다. 따라서 현재 패키지에는 이 파일을 추가하지 않으며, Codex 버전이 바뀌면 호환성을 다시 확인해야 합니다. 설치·활성화만으로 훅이 신뢰되지는 않습니다.
