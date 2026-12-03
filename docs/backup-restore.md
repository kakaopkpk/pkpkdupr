# DB 일시정지 방지와 암호화 백업

Supabase 무료 플랜은 일주일 가까이 DB 활동이 없으면 프로젝트를 일시정지하고, 백업을 제공하지 않습니다. GitHub Actions 예약 작업 두 개로 보완합니다.

| workflow | 위치 | 주기 | 하는 일 |
| --- | --- | --- | --- |
| `db-keepalive.yml` | 이 저장소 | 3일마다(UTC 18:17) + 수동 | 운영 DB에서 `players` 수를 조회한다. 실패하면 workflow가 실패로 표시된다(알림 대상은 아래 "주의" 참고) |
| `db-backup.yml` | 비공개 저장소 [`kakaopkpk/pkpkdupr-backup`](https://github.com/kakaopkpk/pkpkdupr-backup) | 매일 1회(UTC 18:23, KST 03:23) + 수동 | `pg_dump` → `gzip` → `age` 암호화 → 그 저장소 `backups/`에 커밋. 30일 지난 파일은 삭제한다 |

백업 workflow는 백업 저장소 안에서 돌고 기본 `GITHUB_TOKEN`으로 자기 저장소에 push합니다. `kakaopkpk` 조직은 deploy key를 막아 두었으므로 저장소 사이 push 키를 쓰지 않습니다.

하루 백업은 파일 두 개입니다.

| 파일 | 내용 |
| --- | --- |
| `backups/YYYY-MM-DD.sql.gz.age` | `public` 스키마 전체(`supabase/migrations/`로 만든 앱 테이블의 구조와 데이터) |
| `backups/YYYY-MM-DD.auth.sql.gz.age` | 로그인 계정 `auth.users`·`auth.identities`의 데이터만. 구조는 Supabase가 관리한다 |

- `storage`(아바타 파일)는 백업하지 않습니다. 잃으면 회원이 다시 올립니다.
- 덤프 평문은 파이프로만 흘러 디스크·로그·artifact에 남지 않습니다. 저장소에는 암호화된 파일만 올라갑니다.
- 파일명 날짜는 UTC 기준입니다. 같은 날 다시 실행하면 그날 파일을 덮어씁니다.
- `pg_dump` 클라이언트 메이저 버전은 백업 저장소 `db-backup.yml`의 `PG_MAJOR`이며 이 저장소 `supabase/config.toml`의 `[db] major_version`과 같게 유지합니다. Supabase 프로젝트의 Postgres 메이저가 바뀌면 둘을 함께 올립니다.

## 설정

백업 저장소(`kakaopkpk/pkpkdupr-backup`) Settings → Secrets and variables → Actions에 둡니다. 접근 권한은 운영진으로 최소화합니다.

| 종류 | 이름 | 값 |
| --- | --- | --- |
| Secret | `SUPABASE_DB_URL` | Supabase 대시보드 → Connect → **Session pooler** 접속 문자열. 비밀번호 자리 표시자를 실제 DB 비밀번호로 바꾸고(특수문자는 URL 인코딩) 끝에 `?sslmode=require`를 붙인다 |
| Variable | `BACKUP_AGE_PUBLIC_KEY` | age 공개키(`age1...`) |

- Session pooler를 쓰는 이유: Direct connection은 IPv6 전용이라 IPv4만 지원하는 GitHub Actions 러너에서 접속되지 않습니다.
- `sslmode=require`를 붙이는 이유: 지정하지 않으면 libpq 기본값(`prefer`)이라 TLS가 거부될 때 평문 연결로 내려갈 수 있습니다.
- 운영 DB 비밀번호를 바꾸면 이 저장소의 `SUPABASE_DB_URL`·`SUPABASE_DB_PASSWORD`(keepalive·배포용)와 백업 저장소의 `SUPABASE_DB_URL`을 함께 바꿉니다.

### age 키 쌍

운영진 한 명이 로컬에서 만듭니다(`brew install age` 또는 `apt install age`).

```bash
age-keygen -o pkpkdupr-backup-key.txt
# Public key: age1...   ← 이 값이 공개키
```

- **공개키**(`age1...`)만 백업 저장소 variable `BACKUP_AGE_PUBLIC_KEY`에 등록합니다. 개인키 파일은 저장소·채팅·이슈에 절대 올리지 않습니다.
- 개인키는 **운영진 2명 이상**이 각자 비밀번호 관리자 등 안전한 곳에 보관합니다. 개인키를 잃으면 모든 백업을 복호화할 수 없습니다.
- 개인키 보관자가 바뀌면 새 키 쌍을 만들고 공개키 variable을 교체합니다. 교체 전에 만든 백업은 이전 개인키로만 복호화되므로, 이전 개인키도 백업 보존 기간(30일) 동안 유지합니다.

## 수동 실행

```bash
gh workflow run db-backup.yml --repo kakaopkpk/pkpkdupr-backup
gh run list --workflow db-backup.yml --repo kakaopkpk/pkpkdupr-backup --limit 5
gh workflow run db-keepalive.yml --repo kakaopkpk/pkpkdupr
```

## 복원 절차

복원에는 `age`, `gunzip`, `psql`(Postgres 17 이상)이 필요합니다. 덤프에 Postgres 17 설정이 들어 있어 더 낮은 버전에는 복원되지 않습니다.

복원 대상은 **Supabase 프로젝트**입니다. `players.auth_user_id`가 `auth.users`를 가리키는 외래 키라서, auth 스키마가 없는 일반 Postgres에는 public 덤프가 끝까지 들어가지 않습니다.

### 1. 백업 파일 받기

```bash
git clone git@github.com:kakaopkpk/pkpkdupr-backup.git
ls pkpkdupr-backup/backups/
```

### 2. 대상 준비

- 새 Supabase 프로젝트: 마이그레이션을 적용하지 않은 상태로 둡니다. `public` 스키마가 비어 있어야 합니다.
- 기존 프로젝트를 되돌릴 때(마이그레이션이 적용된 로컬 Supabase 스택 포함): 먼저 그 시점 백업을 하나 더 받아 둔 뒤, 로그인 계정과 `public`의 테이블을 지웁니다. 되돌릴 수 없는 작업이므로 대상을 두 번 확인합니다. `public` 스키마 자체는 지우지 않습니다. Supabase가 스키마에 걸어 둔 역할별 권한(`anon`·`authenticated`·`service_role`)이 함께 사라지고, 덤프는 `--no-privileges`라서 복원해도 돌아오지 않기 때문입니다.

  ```sql
  -- players 등 auth.users를 가리키는 public 테이블도 함께 비워진다
  TRUNCATE auth.users CASCADE;
  DO $$
  DECLARE t record;
  BEGIN
    FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
      EXECUTE format('DROP TABLE public.%I CASCADE', t.tablename);
    END LOOP;
  END
  $$;
  ```

  - 마이그레이션 적용 이력(`supabase_migrations.schema_migrations`)은 지우지 않으므로, 백업 뒤에 적용된 마이그레이션이 있으면 이력은 "적용됨"인데 스키마는 옛것이 됩니다. 복원한 뒤 "6. 기존 프로젝트를 되돌린 뒤 이력 맞추기"를 합니다.

### 3. 복호화 후 복원 (Auth → public 순서)

```bash
# 대상 DB 접속 문자열(Session pooler 또는 로컬 Supabase)
TARGET_DB_URL="postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require"
DAY=2026-01-01

# 1) 로그인 계정. public의 외래 키가 이 사용자들을 가리키므로 먼저 넣는다
age --decrypt -i pkpkdupr-backup-key.txt "pkpkdupr-backup/backups/${DAY}.auth.sql.gz.age" \
  | gunzip \
  | psql "$TARGET_DB_URL" --set ON_ERROR_STOP=1

# 2) 앱 테이블. 덤프의 public 스키마 생성 구문은 이미 있는 스키마와 충돌하므로 sed로 지운다
age --decrypt -i pkpkdupr-backup-key.txt "pkpkdupr-backup/backups/${DAY}.sql.gz.age" \
  | gunzip \
  | sed -e '/^CREATE SCHEMA public;$/d' -e '/^COMMENT ON SCHEMA public /d' \
  | psql "$TARGET_DB_URL" --set ON_ERROR_STOP=1
```

- `--no-owner --no-privileges`로 덤프했으므로 테이블 소유자는 접속한 사용자가 되고 별도 role 없이 복원됩니다. RLS 활성화(정책 없음)는 그대로 복원됩니다.
- 새 Supabase 프로젝트로 옮기는 경우 복원 뒤 `SUPABASE_DB_URL` secret(두 저장소), 앱의 DB 연결 설정, Auth·Storage 설정을 새 프로젝트 기준으로 바꿉니다. 복원한 계정은 비밀번호 해시째 들어오므로 회원은 같은 비밀번호로 로그인합니다.
  - 그 밖에 할 일은 4단계 확인 뒤 "5. 새 프로젝트로 복원한 뒤 할 일"을 따릅니다.

### 4. 확인

```bash
psql "$TARGET_DB_URL" -c "SELECT count(*) FROM players"
psql "$TARGET_DB_URL" -c "SELECT count(*) FROM players WHERE auth_user_id IS NOT NULL"
psql "$TARGET_DB_URL" -c "\dt"   # supabase/migrations/의 테이블이 모두 있는지 확인
```

### 5. 새 프로젝트로 복원한 뒤 할 일

백업에는 `public` 스키마와 Auth 계정만 들어 있습니다. 새 프로젝트에는 마이그레이션 적용 이력, Storage 버킷, Realtime 정책, cron 작업, Vault 값, 함수, 배포 설정이 없으므로 아래 순서로 채웁니다.

> 이 절과 6절의 절차는 아직 실제로 돌려 보지 않았습니다. 특히 빈 프로젝트에서 `supabase migration repair`가 이력 테이블을 만들어 기록하는지, 그 뒤 `supabase db push`가 백업 뒤 마이그레이션만 적용하는지는 확인하지 않았습니다. 다음 복원 시험 때 새 프로젝트로 한 번 돌려 보고 결과로 이 문서를 고칩니다.

#### 5-1. 백업 시점의 마이그레이션 버전 정하기

백업에는 적용 이력이 없습니다. 운영 DB에 마이그레이션을 적용하는 것은 `supabase-deploy.yml` 실행뿐이므로, 백업 전에 마지막으로 성공한 그 실행의 커밋에 든 `supabase/migrations/` 파일이 백업 시점에 적용된 마이그레이션입니다.

1. 백업 시각을 확인합니다. 파일명 날짜는 UTC이고, 같은 날 다시 실행하면 덮어쓰므로 백업 저장소의 커밋 시각을 봅니다.

   ```bash
   git -C pkpkdupr-backup log -1 --format=%cI -- "backups/${DAY}.sql.gz.age"
   ```

2. 그 시각 전에 끝난 `supabase-deploy` 성공 실행 중 가장 늦은 것을 고릅니다. 마이그레이션은 릴리즈 발행이 아니라 이 실행의 `db push`가 적용하므로, 실행이 끝난 시각(`updatedAt`)을 백업 시각과 비교합니다. 릴리즈 발행과 수동 실행(`workflow_dispatch`) 모두 이 목록에 나옵니다.

   ```bash
   gh run list -R kakaopkpk/pkpkdupr --workflow supabase-deploy.yml --status success --limit 50 \
     --json event,headBranch,headSha,createdAt,updatedAt
   ```

   - 목록에 백업 시각 전 실행이 없으면(오래된 백업) `--limit`을 늘립니다.
   - 덤프는 백업 커밋보다 몇 분 앞서 뜹니다. 고른 실행이 백업 시각 바로 전에 끝났거나 백업 시각에 걸쳐 돈 실행이 있으면, 그 실행의 마이그레이션이 덤프에 들었는지 확실하지 않습니다. 이때는 두 후보 커밋 사이에 추가된 마이그레이션이 만드는 테이블·컬럼이 4단계 결과에 있는지 보고 정합니다.

3. 그 실행의 커밋(`headSha`)으로 마이그레이션 버전 목록을 만듭니다.

   ```bash
   TAG=<headSha>   # 2에서 고른 실행의 커밋
   git fetch origin --tags
   git ls-tree --name-only "$TAG" supabase/migrations/ \
     | sed -nE 's#^supabase/migrations/([0-9]+)_.*\.sql$#\1#p' > backup-versions.txt
   ```

#### 5-2. 마이그레이션 적용 이력 맞추기

새 프로젝트의 적용 이력은 비어 있습니다. 그대로 두면 다음 배포의 `supabase db push`가 첫 마이그레이션(`IF NOT EXISTS` 없는 `CREATE TABLE`)부터 다시 적용하려다 실패합니다.

```bash
pnpm exec supabase migration repair --db-url "$TARGET_DB_URL" --status applied $(cat backup-versions.txt)
pnpm exec supabase migration list --db-url "$TARGET_DB_URL"
```

- `backup-versions.txt`의 버전만 "적용됨"으로 기록합니다.
- 백업 뒤에 릴리즈된 마이그레이션은 기록하지 않습니다. 5-5의 배포가 `db push`로 적용합니다.
- `migration list`에서 `backup-versions.txt`의 버전은 Local·Remote에 모두 있고, 그 뒤 버전은 Local에만 있어야 합니다(작업 트리가 `$TAG`보다 새 main일 때).

#### 5-3. public 밖 객체 다시 만들기

`public` 밖 객체를 만드는 마이그레이션은 덤프에 들어 있지 않으므로, 대시보드 SQL Editor에서 파일 내용을 통째로 다시 실행합니다. 내용은 `git show "$TAG":supabase/migrations/<파일>`로 꺼냅니다.

| 파일 | 만드는 것 |
| --- | --- |
| `20261110020000_avatars_storage_bucket.sql` | `storage.buckets`의 `avatars` 버킷 |
| `20261120024201_data_sync_realtime_policy.sql` | `realtime.messages`의 `data_sync_authenticated_receive` select 정책 |
| `20261202054336_regular_sessions_cron.sql` | `pg_cron`·`pg_net` 확장, cron 작업 `regular-sessions`·`cron-history-cleanup` |

- `backup-versions.txt`에 있는 파일만 다시 실행합니다. 없는 파일은 5-5의 배포가 적용하므로, 여기서 실행하면 배포 때 `create policy` 등이 이미 있다며 실패할 수 있습니다.
- 다시 실행하면 안 되는 파일 두 개가 있습니다. 둘 다 뒤 마이그레이션이 지운 cron 작업을 만들어, 다시 실행하면 없앤 작업이 되살아납니다.
  - `20261110010000_auto_approval_cron.sql`: cron 작업 `auto-approvals`를 만든다. `20261111055350_remove_match_approvals.sql`이 지웠다.
  - `20261202054825_session_push_reminders.sql`: cron 작업 `session-reminders`와 public 테이블 `push_subscriptions`·`session_reminder_logs`를 만든다. `20261202074837_remove_session_push_reminders.sql`이 지웠다.
- 다 하면 cron 작업은 `docs/deploy.md` "3-2. 예약 작업"의 표와 같아야 합니다(`SELECT jobname, schedule FROM cron.job;`).
- `public` 밖 객체(storage·realtime·cron·vault 등)를 만들거나 지우는 마이그레이션을 새로 추가하면 이 표나 "다시 실행하면 안 되는 파일"에 더합니다.

#### 5-4. 새 프로젝트 값으로 설정 다시 등록하기

절차는 `docs/deploy.md`의 해당 절을 따르고, 값만 새 프로젝트 기준으로 넣습니다.

- Vault `project_url`·`cron_secret`: "3-2. 예약 작업"의 설정 2.
  - Vault 값을 넣기 전에는 cron 작업이 돌아도 요청을 보내지 않습니다(`return_message`가 `SELECT 0`).
- 함수 secrets(`DATABASE_URL`·`CORS_ALLOWED_ORIGINS`·`CRON_SECRET`·구글 캘린더 값 등): "3. 함수 secrets", "3-1. 구글 캘린더 연동".
  - `CRON_SECRET`은 Vault `cron_secret`과 같은 값이어야 합니다.
- GitHub secrets·variables(배포용 `SUPABASE_ACCESS_TOKEN`·`SUPABASE_DB_PASSWORD`·`SUPABASE_PROJECT_REF`): "2. GitHub secrets·variables".
- GitHub variables(Pages용 `VITE_API_BASE_URL`·`VITE_SUPABASE_URL`·`VITE_SUPABASE_ANON_KEY`): "7. GitHub Pages (web·admin)"의 "Pages 설정".
- 로그인 설정과 Auth URL: "4. 로그인 설정", "7. GitHub Pages (web·admin)"의 "Supabase Auth URL".

#### 5-5. 배포하기

새 프로젝트에는 Edge Function `api`가 없고 web·admin은 옛 프로젝트 주소로 빌드돼 있습니다. 5-4를 마친 뒤 배포해야 앱이 새 프로젝트로 돕니다.

- 새 릴리즈를 발행하거나, 지금 운영 중인 태그로 `supabase-deploy`·`pages`를 수동 실행합니다(`gh workflow run supabase-deploy.yml --ref <태그>`, `gh workflow run pages.yml --ref <태그>`).
- `supabase-deploy`의 `db push`가 백업 뒤에 릴리즈된 마이그레이션을 적용합니다.

#### 5-6. 아바타

- `players.avatar_url`은 옛 프로젝트 Storage의 공개 주소를 그대로 가리킵니다. 아바타 파일은 백업하지 않습니다.
- 옛 프로젝트가 살아 있는 동안은 그대로 보이지만, 옛 프로젝트를 지우거나 Storage를 잃으면 보이지 않습니다. 그때는 회원이 다시 올립니다.

### 6. 기존 프로젝트를 되돌린 뒤 이력 맞추기

2단계 "기존 프로젝트를 되돌릴 때"는 `public` 테이블만 지우고 적용 이력은 그대로 둡니다. 백업 뒤에 적용된 마이그레이션이 있으면 이력은 "적용됨"인데 스키마는 옛것이라, 다음 배포의 `db push`도 그 마이그레이션을 다시 적용하지 않습니다.

1. 5-1로 `backup-versions.txt`를 만듭니다.
2. 이력에는 있지만 `backup-versions.txt`에 없는 버전을 찾습니다.

   ```bash
   psql "$TARGET_DB_URL" -At -c "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version" \
     | grep -vxF -f backup-versions.txt > after-backup-versions.txt
   cat after-backup-versions.txt
   ```

3. 비어 있지 않으면 그 버전들을 미적용으로 기록합니다.

   ```bash
   pnpm exec supabase migration repair --db-url "$TARGET_DB_URL" --status reverted $(cat after-backup-versions.txt)
   ```

4. 그 버전 중 5-3 표의 파일이 있으면, 그 객체는 `public` 밖이라 지워지지 않고 남아 있습니다.
   - `20261110020000_avatars_storage_bucket`·`20261202054336_regular_sessions_cron`은 다시 적용돼도 되므로 그대로 둡니다.
   - `20261120024201_data_sync_realtime_policy`는 이미 있으면 실패하므로 배포 전에 지웁니다: `DROP POLICY IF EXISTS "data_sync_authenticated_receive" ON realtime.messages;`
5. 지금 운영 중인 태그로 `supabase-deploy`를 수동 실행해 그 마이그레이션을 다시 적용합니다(5-5).

### 복원 시험

로컬 Supabase 스택(`pnpm db:start`, Docker 필요)을 대상으로 합니다. 로컬 DB에는 마이그레이션이 이미 적용돼 있으므로 2단계는 "기존 프로젝트를 되돌릴 때"를 따르고, 이어서 3~4단계를 합니다. 접속 문자열은 `postgresql://postgres:postgres@127.0.0.1:54322/postgres`입니다. 시험 뒤 `pnpm db:reset`으로 로컬 DB를 되돌립니다.

- 이 시험은 덤프 복호화·복원과 public 데이터만 확인합니다. 새 프로젝트 경로(5절)는 확인하지 못합니다.
  - 로컬 스택에는 Storage 버킷·Realtime 정책·cron 작업·적용 이력이 마이그레이션으로 이미 있어, 새 프로젝트에서 빠지는 것이 드러나지 않습니다.
  - 6절도 로컬에서는 작업 트리 마이그레이션이 이미 모두 적용돼 있어, 백업보다 새 마이그레이션이 있을 때만 드러납니다.
- 새 프로젝트 경로는 임시 Supabase 프로젝트를 만들어 5절까지 돌려 봐야 확인됩니다. 분기 시험 중 가끔은 이렇게 하고, 끝나면 임시 프로젝트를 지웁니다.

## 주의

- **예약 작업 비활성화**: 공개 저장소(이 저장소)는 60일 동안 저장소 활동이 없으면 GitHub가 예약 workflow를 자동으로 끈다. Actions 탭에 비활성화 안내가 보이면 workflow를 다시 활성화한다. 백업 저장소는 매일 커밋하므로 해당하지 않는다.
- **실패 알림**: workflow가 실패하면 Actions에 실패로 표시된다. GitHub는 예약 workflow 실패 알림을 그 workflow의 cron을 마지막으로 수정한(또는 다시 활성화한) 사용자에게만 보내며, 개인 알림 설정을 따른다. 그 외 운영진은 자동 알림을 받지 않으므로 Actions 탭을 주기적으로 확인한다. 백업이 며칠째 올라오지 않으면 `pkpkdupr-backup`의 `backups/` 최신 파일 날짜를 확인한다.
- **보존 기간**: 30일이 지난 파일은 트리에서 지우지만 git 히스토리에는 남는다(암호화된 상태). 저장소가 커지면 히스토리를 정리한다.
- **복원 시험**: 개인키로 실제 복호화·복원이 되는지 분기마다 한 번 확인한다.
