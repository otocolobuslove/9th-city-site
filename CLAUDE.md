# 9th-city-site

旭川市非公式Vtuber「九日なここ」の非公式ファンサイト（GitHub Pages のプロジェクトサイト）。
静的 HTML のみで、ページのビルドツールは使わない（CSS は各ページの中に書く）。

## 構成

| パス | 内容 |
| --- | --- |
| `index.html` | メインページ（プロフィール・活動歴など） |
| `request.html` | GitHub Discussions での要望の出し方ガイド |
| `marshmallow.html` | マシュマロ対応表 |
| `stats.html` | YouTube統計 2026年版（視聴回数・高評価数のグラフ、相関、仮説）。2026-12-19 時点のデータを埋め込み、相関はページ内の JS で計算する。本文の数値は手書きなので、データを替えたら本文も直す。他ページからはリンクしない独立ページ |
| `sitemap.xml` | ページを変更したら `lastmod` を更新する（下記「ページの日付」） |
| `quiz/` | 旭川クイズ（公開されるページ）。他ページからはリンクしない独立ページ |
| `quiz-src/` | 旭川クイズの元データと生成スクリプト |
| `100q/` | 100の質問（配信ネタの「100問チャレンジ」）。他ページからはリンクしない独立ページ |
| `sugoroku/` | 旭川市 振り返りすごろく（年末の配信ネタ）。他ページからはリンクしない独立ページ |
| `presentation/` | 旭川フラッシュPR（名所や名物の画像を一瞬見て即興でPRする配信ネタ）。他ページからはリンクしない独立ページ |
| `.github/workflows/build-quiz.yml` | クイズのデータを自動で再生成する CI |

`main` ブランチの内容がそのまま GitHub Pages で公開される。

### `main` は直接 push できない（Rulesets で保護）

`main` は GitHub の Rulesets（`protect-main`）で保護していて、**直接 push できない**（force push・削除も不可）。変更は必ず次の流れで入れる。

1. 作業前に `main` で `git pull` する（GitHub 上での直接編集や PR のマージが入るため）。
2. 作業用のブランチを切って commit し、そのブランチを push する。
3. `main` 向けの PR を作り、マージする（承認は不要。マージ方法は merge / squash / rebase のどれでもよい）。

「push までお願い」と言われたときも、`main` へは push せず、ブランチを push して PR を出す。

## ページの日付

`index.html` / `request.html` / `marshmallow.html` は、検索結果に正しい日付が出るよう、同じ日付を次の 3 か所に書いている。内容を更新したら、すべて揃えて更新する（日付は日本時間）。

1. タイトル下の `<p class="page-dates">` … 「最終更新日」（`<time datetime>` と表示の両方）
2. `<head>` の構造化データ（`application/ld+json` の `WebPage`）の `dateModified`
3. `sitemap.xml` の `lastmod`

「公開日」と `datePublished` はページを最初に公開した日なので変えない。見た目だけの修正や誤字の修正では日付を進めない（中身が変わっていないのに日付だけ新しくすると、Google に不自然な更新とみなされうる）。

## ページごとの説明

クイズ・100の質問・すごろく・フラッシュPRの仕組みやデータの書式は、それぞれのフォルダの `CLAUDE.md` に分けている（そのフォルダのファイルを開くと読み込まれる）。触る前に読むこと。

| 対象 | 説明のファイル |
| --- | --- |
| 旭川クイズ（`quiz/`・`quiz-src/`・`build-quiz.yml`） | `quiz-src/CLAUDE.md`（`quiz/` だけを直すときも読む） |
| 100の質問（`100q/`） | `100q/CLAUDE.md` |
| 旭川市 振り返りすごろく（`sugoroku/`） | `sugoroku/CLAUDE.md` |
| 旭川フラッシュPR（`presentation/`） | `presentation/CLAUDE.md` |

ローカルでの確認は、リポジトリの直下で次を動かして `http://localhost:8000/` 以下を開く（`crypto.subtle`・音声認識・`fetch` がファイルを直接開いたのでは動かないため）。

```sh
python -m http.server 8000 --bind 127.0.0.1
```
