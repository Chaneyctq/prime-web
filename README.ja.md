# Prime Web

[English](./README.md) | [简体中文](./README.zh-CN.md) | [Русский](./README.ru.md)

[Prime Agent](https://www.primeintellect.ai/) 向けのローカル・ブラウザーワークベンチです。ビジュアルシステムとインタラクションモデルは、MIT ライセンスの [agegr/pi-web](https://github.com/agegr/pi-web) を直接ベースにしています。帰属表示は [UPSTREAM.md](./UPSTREAM.md) を参照してください。

Prime Web はエージェントの実行を Prime Agent デーモン内に維持します。ブラウザーはローカルの Next.js API ルートとのみ通信し、サーバーが `DaemonClient` と `DaemonAgentConnection` を通じて永続セッションに接続します。

## MVP 機能

- Prime Agent セッションの閲覧、関連付け、再開、名前変更、分岐、削除。
- SSE によるプロンプト応答のストリーミングと、リフレッシュ・再接続後の永続スナップショットからの復元。
- モデルと思考レベルの制御、中断、steer、フォローアップ、コンパクション、Bash・Python・ツール呼び出しのレンダリング。
- プロジェクト単位のファイルブラウザー、安全なプレビュー、Git status/diff、worktree ナビゲーション。
- Persistent Goal、自律アクティビティ、RLM サブエージェント、ハートビート、スケジュールを表示する Prime ステータスシェルフ。
- デーモンの認証情報とソケット詳細は常にサーバー側に保持。デフォルトは loopback のみで待ち受け。

## 要件

- Node.js 22.19 以降。
- Prime Agent のインストールと認証が完了していること。Prime Web は同じインストールに含まれる `prime-agent` Node パッケージを使用します。
- Prime Agent デーモンの実行を推奨します。必要な場合、Prime Web は `prime-agent --mode daemon` を起動できます。

## クイックスタート

```bash
npm install
npm run dev
```

[http://127.0.0.1:30142](http://127.0.0.1:30142) を開きます。ポート `30142` は pi-web のデフォルト `30141` と意図的に異なります。明示的に設定しない限り、サーバーは `127.0.0.1` のみで待ち受けます。

Prime Agent が標準外の場所にインストールされている場合は `PRIME_AGENT_BIN` を設定してください。デーモンソケットを指定するには、必要に応じて `PRIME_AGENT_DAEMON_SOCKET` も設定します。

## 設定

ポートとホスト名では、コマンドラインオプションが対応する環境変数より優先されます。`--no-open` または `PRIME_WEB_NO_OPEN=1` でブラウザーの自動起動を無効にできます。

| オプションまたは環境変数 | 用途 | デフォルト |
| --- | --- | --- |
| `--port <port>`、`-p <port>`、または `PORT` | サーバーポート | `30142` |
| `--hostname <host>`、`-H <host>`、または `PRIME_WEB_HOSTNAME` | バインドするホスト名 | `127.0.0.1` |
| `--no-open` または `PRIME_WEB_NO_OPEN=1` | ブラウザーを自動的に開かない | 自動的に開く |
| `PRIME_WEB_ALLOWED_HOSTS` | 追加で許可するプロキシまたはカスタムホスト名。複数はカンマ区切りで完全一致 | 未設定 |
| `PRIME_WEB_PASSWORD` | HTTP Basic Auth を有効化。ユーザー名は常に `pi` | 認証なし |

例：

```bash
prime-web -p 8080 -H 0.0.0.0 --no-open
```

### リモートアクセス

loopback 以外のアドレスにバインドすると、高い権限の操作を実行できるエージェントがネットワークに公開されます。信頼できる LAN で使用する場合も、十分に長いランダムなパスワードを設定してください。

```bash
PRIME_WEB_PASSWORD='十分に長いランダムなパスワード' prime-web --hostname 0.0.0.0
```

Basic Auth は転送中のパスワードを暗号化しません。Prime Web を平文 HTTP でインターネットに公開せず、信頼できるリバースプロキシによる HTTPS または信頼できる VPN を使用してください。リバースプロキシが外部ホスト名を送る場合は、その完全一致の名前を `PRIME_WEB_ALLOWED_HOSTS` に追加します。この許可リストは Prime Web のバインド先を変更しません。

### HTTP プロキシ

サーバー側のモデル・API リクエストは標準の `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY` 環境変数を使用します。

macOS または Linux：

```bash
HTTP_PROXY=http://127.0.0.1:7890 \
HTTPS_PROXY=http://127.0.0.1:7890 \
NO_PROXY=localhost,127.0.0.1 \
npx @agegr/prime-web@latest
```

Windows PowerShell：

```powershell
$env:HTTP_PROXY = "http://127.0.0.1:7890"
$env:HTTPS_PROXY = "http://127.0.0.1:7890"
$env:NO_PROXY = "localhost,127.0.0.1"
npx @agegr/prime-web@latest
```

## 注意事項

- **エージェントデータ：**セッションとそのライフサイクルは Prime Agent デーモンおよび `~/.prime/agent` によって管理されます。Prime Web はブラウザーや Next.js プロセス内でエージェントを実行しません。
- **ファイルシステム境界：**ファイル API は、既知のセッション/プロジェクトルートと `PRIME_WEB_ALLOWED_ROOTS` で明示的に指定したルートに制限されます。
- **認証情報：**Provider キー、認証ファイル、デーモンソケットのパスはブラウザーコードに返されません。
- **上流プロジェクト：**UI は pi-web v0.8.8 を起点とし、その MIT ライセンスと帰属表示を維持しています。

## 開発

```bash
npm install
npm run dev
```

Prime Web 開発サーバーは [http://127.0.0.1:30142](http://127.0.0.1:30142) で動作します。一般的なチェック：

```bash
npm test
node_modules/.bin/tsc --noEmit
npm run lint
```

通常の開発では `next build` や `npm run build` を実行しないでください。`.next/` に書き込まれ、Prime Web 開発サーバーに干渉する可能性があります。ビルドはリリース時にのみ行ってください。

コントリビューター向けガイド：[Internationalization](./docs/i18n.md) と [Release process](./docs/release.md)。

## リポジトリ構成

```text
app/             Next.js UI と API ルート
components/      React UI コンポーネント
hooks/           クライアントの状態と操作に関する hooks
lib/             セッション、エージェント、モデル、ファイル、Git、セキュリティのロジック
public/          静的アセットと PWA ファイル
bin/             npm CLI エントリポイントと起動オプションの解析
docs/            ユーザーおよびコントリビューター向けの個別ガイド
```

アーキテクチャの説明と詳細なファイルマップについては [AGENTS.md](./AGENTS.md) を参照してください。

## ライセンス

[MIT](./LICENSE)
