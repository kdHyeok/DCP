# DCP Sync

개인 PC 설정을 GitHub 비공개 저장소에 저장하고 다른 PC에서 선택해 가져옵니다. 서버, 예약 작업, DCP 본체가 필요 없습니다. 이 플러그인은 사용자가 요청할 때만 실행됩니다.

## 설치

Node.js 18.3 이상, GitHub CLI(`gh`), 본인 소유의 비공개 `my-environment` 저장소가 필요합니다. `gh auth status`에서 대상 계정을 확인하세요. 로그인 전에는 `gh auth login`을 실행합니다. 저장소가 없을 때만 `gh repo create my-environment --private --add-readme`로 첫 커밋을 만듭니다. 기본 브랜치에 직접 쓸 권한이 필요합니다. Windows에서는 PATH에 등록하지 않은 `~/.dcp/sync/bin/gh.exe`도 사용할 수 있습니다.

DCP 저장소 루트에서 사용하는 호스트의 명령만 실행합니다. 이미 `dcp-local`을 등록했다면 첫 줄은 생략합니다.

```powershell
codex plugin marketplace add .
codex plugin add dcp-sync@dcp-local
```

```powershell
claude plugin marketplace add .
claude plugin install dcp-sync@dcp-local
```

새 채팅에서 다음 문구를 사용합니다. 셸에 전역 `dcp` 명령을 추가하지 않습니다.

| 채팅 | 동작 |
|---|---|
| `dcp diff` | 파일별 방향과 다른 PC가 마지막으로 올린 버전 목록의 차이를 읽기 전용으로 표시 |
| `dcp push` | 이 PC에서 바뀐 설정과 기기별 목록을 골라 한 커밋으로 전송 |
| `dcp pull` | 저장소에서 바뀐 설정만 골라 로컬에 백업 후 적용 |

## 관리 범위

| 저장소 파일 | 로컬 대상 |
|---|---|
| `codex/AGENTS.md` | `~/.codex/AGENTS.md` |
| `claude/CLAUDE.md` | `~/.claude/CLAUDE.md` |
| `windows/profile.ps1` | `~/Documents/PowerShell/profile.ps1` |
| `windows/terminal.json` | Windows Terminal 안정판의 LocalState/settings.json |
| `windows/keyboard.json` | PowerToys Keyboard Manager의 default.json. WindowsApps의 pwsh.exe 경로는 PC마다 변환 |
| `devices/<OS>-<기기 식별자>.json` | OS 빌드, 아키텍처, 도구 버전, Codex에서 활성화된 플러그인의 최고 캐시 버전, Claude 사용자 플러그인 목록 |

기기 식별자는 컴퓨터 이름의 해시 일부입니다. 같은 이름을 가진 동일 OS 기기는 목록을 공유하게 됩니다. Windows 설정은 기본 위치에 한해 다룹니다. 다른 OS에서는 두 개인 지침과 기기별 목록을 지원합니다. 기기별 목록은 비교에 쓰며 자동으로 소프트웨어를 설치하거나 삭제하지 않습니다. Codex의 캐시 버전과 실제 실행 중인 버전은 다를 수 있습니다.

인증 파일, 전체 config.toml, 셸 기록, 프로젝트 파일은 업로드하지 않습니다. 지정된 파일에서도 흔한 인증 문자열, 256 KiB 초과 파일, 심볼릭 링크, 비정상 텍스트를 차단합니다. 자동 검사는 모든 비밀값을 찾을 수 없습니다. 개인 지침과 프로필의 내용 및 대상 계정을 확인한 뒤 전송하세요. 프로필과 단축키는 다음 실행 시 프로그램을 실행할 수 있습니다. 신뢰하는 변경만 적용하세요.

## 직접 실행과 충돌 처리

저장소 루트에서 아래처럼 직접 실행할 수도 있습니다.

```powershell
$sync = 'plugins/dcp-sync/scripts/sync.cjs'
node $sync diff
node $sync push --only 'codex/AGENTS.md,windows/profile.ps1'
# selected와 repo 확인 후 위 명령에서 받은 preview 값을 사용
node $sync push --only 'codex/AGENTS.md,windows/profile.ps1' --apply <미리보기ID>
node $sync pull
node $sync pull --apply <미리보기ID>
```

`--apply` 없이는 쓰지 않습니다. `--only`를 생략하면 지정한 방향에서 충돌이 없는 항목을 모두 선택합니다. 일치하는 파일도 첫 실행에서 기준을 잡으려면 미리보기 ID로 한 번 적용합니다. 미리보기 이후 저장소나 파일이 바뀌면 다시 비교해야 합니다.

- `same`은 양쪽이 같습니다. `push`와 `pull`은 변경 방향입니다.
- `conflict`는 양쪽 모두 바뀌었거나 처음부터 내용이 다른 경우입니다. 기본 보류합니다. 원하는 쪽의 전체 파일로 교체하려면 방향과 `--only`로 파일을 명시하고 새 미리보기를 검토합니다.
- `missing-local`, `missing-remote`는 이전에 있던 파일이 한쪽에서 사라진 경우입니다. 자동 삭제하지 않습니다. 복원하려면 파일이 남은 쪽에서 `--only`를 사용합니다.
- `blocked`는 경로, 크기, 형식, 민감 정보 등을 확인해야 하는 항목입니다.

기준은 `~/.dcp/sync/<저장소 ID>/base.json`에, 기존 파일 사본은 같은 폴더의 `backups/` 아래에 남습니다. 내려받을 내용을 검증한 후 파일 단위로 교체합니다. 도중에 중단되면 `dcp diff`로 남은 파일을 확인하고 필요할 때 백업에서 복구합니다. 다른 PC가 먼저 기본 브랜치를 갱신했다면 강제로 덮어쓰지 않습니다.
