# CC Gateway Lite

鏈」鐩槸鏈湴涓汉鑷敤鐨?AI Provider 绠＄悊涓庝唬鐞嗙綉鍏?MVP銆?
## 褰撳墠璺嚎

- 璇█锛歍ypeScript
- UI锛歂ext.js App Router
- 瀛樺偍锛氭湰鍦?JSON 鏂囦欢锛堥伩鍏?Windows/Node 鍘熺敓 SQLite 渚濊禆瀹夎澶辫触锛?- 浠ｇ悊锛氬吋瀹?Anthropic `/v1/messages` 涓?OpenAI `/v1/chat/completions` 鐨勫熀纭€杞彂
- 浣跨敤鍦烘櫙锛欳laude Code / OpenAI SDK / 鏈湴娴嬭瘯宸ュ叿缁熶竴璧版湰鍦扮鍙?
## 鍚姩

```bash
npm install
npm run dev
```

楠岃瘉褰撳墠浠ｇ爜锛?
```bash
npm run verify
```

璁块棶锛?
```text
http://localhost:13500
```

## 棣栨浣跨敤 5 姝?
1. 澶嶅埗 `.env.example` 涓?`.env.local`锛岃缃?`LOCAL_GATEWAY_PROXY_TOKEN`銆乣LOCAL_GATEWAY_ADMIN_TOKEN` 鍜岀ǔ瀹氱殑 `GATEWAY_KEY_ENCRYPTION_SECRET`锛岀劧鍚庨噸鍚?`npm run dev`銆?2. 鎵撳紑 Dashboard锛岃緭鍏ョ鐞嗙 Token 骞剁偣鍑烩€滀娇鐢?Token 鍒锋柊鈥濄€?3. 浣跨敤 Provider 妯℃澘娣诲姞 Anthropic 鎴?OpenAI-compatible Provider锛屽苟淇濆瓨涓婃父鐪熷疄 API Key銆?4. 瀵?Provider 杩愯鈥滄帹鐞嗘鏌モ€濇垨鈥?models鈥濇鏌ワ紝纭 Base URL銆丄PI Key 鍜岄粯璁ゆā鍨嬪彲鐢ㄣ€?5. 鍦ㄢ€滃鎴风閰嶇疆鈥濅腑澶嶅埗 Claude Code 鎴?OpenAI SDK 鐜鍙橀噺锛屽彂璧蜂竴娆¤皟鐢ㄥ悗鍒扳€滄渶杩戣姹傛棩蹇椻€濈‘璁よ姹傝繘鍏ョ綉鍏炽€?
Claude Code 鏈湴浠ｇ悊绀轰緥锛堟湭璁剧疆 `LOCAL_GATEWAY_PROXY_TOKEN` 鏃跺紑鍙戦粯璁ゅ€间负 `sk-local-dev`锛涘鏋滃鍒朵簡 `.env.example`锛岃鏀规垚浣犻厤缃殑浠ｇ悊绔?Token锛夛細

```bash
set ANTHROPIC_BASE_URL=http://localhost:13500
set ANTHROPIC_API_KEY=<LOCAL_GATEWAY_PROXY_TOKEN>
```

OpenAI SDK / OpenAI-compatible 瀹㈡埛绔ず渚嬶細

```bash
set OPENAI_BASE_URL=http://localhost:13500/v1
set OPENAI_API_KEY=<LOCAL_GATEWAY_PROXY_TOKEN>
```

> `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` 鍦ㄨ繖閲屾槸璁块棶鏈湴缃戝叧鐨勪唬鐞嗙浠ょ墝锛屼笉鏄笂娓哥湡瀹?Key銆傜湡瀹?Key 鍦?Web 闈㈡澘鐨?Provider 涓厤缃紝鎴栭€氳繃 `GATEWAY_UPSTREAM_*` 鐜鍙橀噺娉ㄥ叆銆?
## 鐜鍙橀噺涓庡畨鍏?
寤鸿澶嶅埗 `.env.example` 鍒?`.env.local`锛屽苟鑷冲皯璁剧疆涓嬮潰涓夌被鏈湴瀹夊叏閰嶇疆锛?
- `LOCAL_GATEWAY_PROXY_TOKEN`锛氫繚鎶?`/v1/*` 浠ｇ悊鍏ュ彛锛孋laude Code / OpenAI SDK 鏈湴璋冪敤鏃朵綔涓烘湰鍦?token 浣跨敤銆?- `LOCAL_GATEWAY_ADMIN_TOKEN`锛氫繚鎶?`/api/*` 绠＄悊鎺ュ彛锛學eb 鎺у埗鍙伴€氳繃 `x-admin-token` 璁块棶绠＄悊 API銆?- `GATEWAY_KEY_ENCRYPTION_SECRET`锛氬姞瀵嗘湰鍦?`data/gateway-state.json` 涓繚瀛樼殑 Provider API Key锛涢暱鏈熶娇鐢ㄦ椂搴旇缃负绋冲畾鐨勯殢鏈哄瘑閽ワ紝閬垮厤榛樿寮€鍙戝€笺€?
`LOCAL_GATEWAY_TOKEN` 浠呯敤浜庡吋瀹规棫閰嶇疆锛涙柊閰嶇疆寤鸿鏄惧紡鍖哄垎浠ｇ悊绔?token 涓庣鐞嗙 token銆備篃鍙互閫氳繃 `GATEWAY_UPSTREAM_ANTHROPIC_*` / `GATEWAY_UPSTREAM_OPENAI_*` 娉ㄥ叆鍚姩鏃?Provider锛岃繖绫?Provider 鍙弬涓庤繍琛屾椂璺敱锛屼笉浼氬啓鍏ユ湰鍦扮姸鎬佹枃浠躲€?
## 璺敱绛栫暐

- 榛樿鎸?Provider 绫诲瀷閫夋嫨锛歚/v1/messages` 涓?`/v1/messages/*` 浣跨敤 Anthropic Provider锛宍/v1/chat/completions` 绛?OpenAI-compatible 璺緞浣跨敤 OpenAI-compatible Provider銆?- `/v1/models`銆乣/v1/files*`銆乣/v1/batches*` 杩欑被鍙屽崗璁鐐逛細鏍规嵁 `anthropic-version` 鍒ゆ柇锛氬甫 Anthropic 鏍囧噯鐗堟湰澶存椂浼樺厛璧?Anthropic Provider锛屽惁鍒欎繚鎸?OpenAI-compatible 榛樿琛屼负銆?- 璇锋眰浣撻噷鐨?`model` 浼氬厛瑙ｆ瀽妯″瀷鍒悕锛涘埆鍚嶅彲缁戝畾 Provider锛屽苟鍙妸璇锋眰妯″瀷鏀瑰啓涓轰笂娓告ā鍨嬨€?- 鏈寚瀹?Provider 鏃朵細鎸夐粯璁ゆā鍨嬬簿纭尮閰嶃€乣modelPrefixes` 鏈€闀垮墠缂€鍖归厤銆佸綋鍓嶇被鍨嬮粯璁?Provider 鐨勯『搴忛€夋嫨鍊欓€夛紱`round-robin` 鍙湪鍚屼竴鍊欓€夐泦鍚堝唴杞崲棣栭€夐」銆?- `/v1/embeddings` 涓?`/v1/audio/*` 浼氶澶栧熀浜?`/models` 缂撳瓨寮辨帹鏂兘鍔涘仛鍊欓€夐绛涢€夛細鏈夋槑纭兘鍔涜瘉鎹椂浼樺厛淇濈暀鏀寔璇ヨ兘鍔涚殑 Provider锛涜嫢閮芥病鏈夋槑纭瘉鎹紝鍒欎繚鐣欏皻鏃犵紦瀛樼殑 Provider 骞跺湪璺敱妯℃嫙涓彁绀洪闄┿€?- 鍙敤 `x-gateway-provider-id: <provider-id>` 鎸囧畾鏌愪釜鍚敤鐨?Provider锛岃姹傚ご鍙奖鍝嶆湰鍦拌矾鐢憋紝涓嶄細閫忎紶缁欎笂娓搞€?- fallback 榛樿鍙湪缃戠粶閿欒鎴栦笂娓?5xx 鏃跺皾璇曞悓绫诲鐢?Provider锛涜缃腑鍙紑鍚€?29 鍙備笌 fallback鈥濄€傛湭寮€鍚椂 4xx/429 涓嶉噸璇曪紝閬垮厤璁よ瘉閿欒銆侀檺娴佹垨鍙傛暟閿欒閫犳垚閲嶅鎵ｈ垂銆?
## 閰嶇疆瀵煎叆瀵煎嚭

- `GET /api/config` 浼氬鍑鸿劚鏁忛厤缃紝鍖呭惈 `schemaVersion`銆乣exportedAt` 涓?Provider 鎽樿锛涗笉浼氬寘鍚湡瀹?`apiKey`锛屽彧淇濈暀 `hasApiKey`銆?- `POST /api/config` 鍙壒閲忓鍏?Provider銆佹ā鍨嬪埆鍚嶃€佹ā鍨嬫垚鏈笌璁剧疆锛屾牸寮忎负 `{ "providers": [ ... ], "aliases": [ ... ], "costs": [ ... ], "settings": { ... } }`锛涙瘡涓?Provider 蹇呴』鎻愪緵鏄庢枃 `apiKey`銆乣name`銆乣kind`銆乣baseUrl`銆乣defaultModel`銆?- 鍔犲瘑澶囦唤锛歚POST /api/config` 浣跨敤 `{ "mode": "export-backup", "passphrase": "..." }` 瀵煎嚭鍙仮澶嶅瘑閽ョ殑鍔犲瘑鍖咃紱鍐嶇敤 `{ "mode": "backup", "passphrase": "...", "backup": { ... } }` 瀵煎叆銆?- Web 鎺у埗鍙伴《閮ㄦ彁渚涒€滃鍑鸿劚鏁忛厤缃€濓紝椤甸潰涓儴鎻愪緵鏄庢枃瀵煎叆涓庡姞瀵嗗浠藉鍏ュ鍑哄叆鍙ｃ€?
## 瀹㈡埛绔搴?
- 璇锋眰鍙惡甯?`x-gateway-client-id`銆傜綉鍏充細褰掍竴鍖栧悗鍝堝笇瀛樺偍锛岀敤浜庢寜瀹㈡埛绔粺璁′笌闄愰銆?- 璁剧疆椤?`clientDailyTokenLimit` 鍙厤缃瘡涓鎴风鐨勬瘡鏃?Token 纭笂闄愶紱瓒呴杩斿洖 429銆?- 涔熷彲鍦?Dashboard 鍒涘缓鐙珛瀹㈡埛绔?proxy token锛坄/api/clients`锛夛紱鍒涘缓鏃惰繑鍥炰竴娆℃€ф槑鏂?token锛屼箣鍚庡垪琛ㄥ彧鏄剧ず棰勮銆?- 鐙珛瀹㈡埛绔?token 鍙粦瀹氳嚜宸辩殑鏃ラ搴︼紝瑕嗙洊鍏ㄥ眬 `clientDailyTokenLimit`銆?- 鍝嶅簲澶翠細鍥炰紶 `x-gateway-client-id`銆乣x-gateway-client-quota-daily-tokens`銆乣x-gateway-client-quota-daily-limit`銆?- Dashboard Usage 鍖哄煙灞曠ず Client 鑱氬悎銆?
## 鎸佷箙鍖?
- 閰嶇疆涓昏浼樺厛浣跨敤 Drizzle/libsql锛歚data/gateway.db`锛圥rovider/鍒悕/鎴愭湰/瀹㈡埛绔?璁剧疆/妯″瀷缂撳瓨锛夈€?- JSON `data/gateway-state.json` 浠嶅啓鍏ワ紝骞跺湪 Drizzle 涓嶅彲鐢ㄦ椂鍥為€€璇诲彇锛涘悓鏃舵壙杞界煭鏈熸棩蹇椾笌鏃ラ厤棰濊鏁般€?- 璇锋眰鏃ュ織浼氶澶栭暅鍍忓埌 `data/gateway-logs.sqlite`锛屽苟鍙€氳繃 `GET /api/logs/archive` 璺ㄧ獥鍙ｆ煡璇€?- 閰嶇疆灞傝繕浼氬悓姝ュ揩鐓у埌 `data/gateway-config.snapshot.json`銆?
## 鏈嶅姟绔紦瀛樺埛鏂?
- 璁剧疆 `modelCacheRefreshHours > 0` 鍚庯紝鏈嶅姟绔細鍦ㄨ繘绋嬪唴鎸夋渶灏?15 鍒嗛挓鑺傛媿鍚庡彴鍒锋柊杩囨湡 `/models` 缂撳瓨銆?- 涔熷彲鎵嬪姩瑙﹀彂锛歚POST /api/models/refresh?force=1`锛堢鐞嗙 token锛夈€?
## Webhook 鍛婅

- 璁剧疆 `alertWebhookUrl` 鍚庯紝鍙杞绠椼€佺‖棰勭畻銆侀珮閿欒鐜囧彂閫?webhook銆?- 鎵嬪姩娴嬭瘯锛歚POST /api/alerts/test`锛宐ody 鍙€?`{ "message": "..." }`銆?
## 杞婚噺澶氱鎴?
- Provider / 瀹㈡埛绔嚟璇佹敮鎸?`tenantId`銆?- 璇锋眰鍙甫 `x-gateway-tenant-id`锛涜矾鐢遍€夋嫨浼氫紭鍏堝尮閰嶅悓绉熸埛 Provider锛屽啀鍥為€€鍏ㄥ眬 Provider銆?
## Endpoint 寤惰繜鐪嬫澘

- `GET /api/metrics/latency` 杩斿洖鎸夎矾寰勮仛鍚堢殑璇锋眰鏁般€佸钩鍧?鏈€澶у欢杩熴€侀敊璇巼銆?- Dashboard 鐨?Usage 鍖哄煙鎻愪緵鈥淓ndpoint 寤惰繜鐪嬫澘鈥濊〃鏍间笌鍒锋柊鎸夐挳銆?
## 妗岄潰澹?
- 宸叉彁渚?Tauri 鏈€灏忓師鐢熼鏋朵笌 tray/autostart 閰嶇疆鍗犱綅銆?- 璇存槑瑙?`docs/tauri.md`銆傚畬鏁存墦鍖呬粛闇€鏈満 Rust/WebView2銆?- 榛樿浠嶆帹鑽愭湰鏈?Web 鍚姩锛歚npm run dev`銆?
## Usage 缁熻

- 浠ｇ悊浼氬湪涓婃父 JSON 鍝嶅簲鍖呭惈 `usage` 鏃惰褰?input/output/total tokens锛汚nthropic prompt cache 鐨?`cache_creation_input_tokens` / `cache_read_input_tokens` 浼氬苟鍏?input tokens 缁熻銆?- 瀵?SSE 娴佸紡鍝嶅簲锛岀綉鍏充細杈硅浆鍙戣竟瑙ｆ瀽 Anthropic / OpenAI-compatible 鐨?usage 浜嬩欢锛涘彧鏈変笂娓稿疄闄呭彂閫?usage chunk 鏃舵墠鑳藉洖濉?token锛岀敤閲忕己澶辨椂浠嶄細鏄剧ず涓?0銆?- OpenAI-compatible 娴佸紡璇锋眰浼氳嚜鍔ㄨˉ `stream_options.include_usage = true`锛屼互灏介噺璁╁吋瀹规湇鍔″湪娴佺粨鏉熸椂杩斿洖 usage銆?- `GET /api/usage` 杩斿洖鎬婚噺銆佹寜 Provider 鑱氬悎鍜屾寜 Model 鑱氬悎缁撴灉銆?- Web 鎺у埗鍙板睍绀?Token 鐢ㄩ噺鑱氬悎锛屽苟鍦ㄦ渶杩戣姹傛棩蹇椾腑鏄剧ず鍗曟璇锋眰 total tokens銆?- 鏈€杩戣姹傛棩蹇楁敮鎸?limit銆佺姸鎬?Provider/妯″瀷/璺緞绛涢€夈€佹椂闂磋寖鍥淬€佸姞杞芥洿澶氫笌杩囨护缁撴灉瀵煎嚭锛涘綋鍓?JSON 瀛樺偍榛樿鏈€澶氫繚鐣欐渶杩?300 鏉℃棩蹇楋紝鍙湪璁剧疆涓皟鏁翠负 100-2000锛涚瓫閫?鍒嗛〉鍧囧熀浜庤繖涓繚鐣欑獥鍙ｃ€?- 璁剧疆鏀寔鏈堝害鎴愭湰杞绠椼€佹ā鍨嬬紦瀛樿嚜鍔ㄥ埛鏂伴棿闅旓紝浠ュ強 429 fallback 寮€鍏筹紱鏈堝害棰勭畻浠呭憡璀︿笉鎷︽埅璇锋眰銆?
## 璇婃柇涓庤矾鐢辨ā鎷?
- Web 鎺у埗鍙版彁渚涒€滀竴閿瘖鏂€濓紝浼氭鏌ョ綉鍏虫湇鍔°€佺鐞嗙 Token銆丳rovider `/models` 鍙敤鎬с€佽兘鍔涙爣绛捐鐩栧拰鏈€杩戞棩蹇楅敊璇紱璇婃柇涓嶄細鍙戣捣鎺ㄧ悊璇锋眰銆?- 鈥滆矾鐢辨ā鎷熷櫒鈥濆彲杈撳叆 endpoint銆乵odel銆佸彲閫?Provider override銆乣anthropic-version` 澶翠笌鑳藉姏绛涢€夛紙鑷姩/鍏抽棴/鎸囧畾 vision/tools/embeddings/audio锛夛紝棰勮鐪熷疄璇锋眰浼氬懡涓殑 Provider銆佷笂娓告ā鍨嬨€佽兘鍔涚瓫閫夌粨鏋溿€佸懡涓緷鎹拰鍊欓€夊垪琛紱妯℃嫙涓嶄細鎺ㄨ繘 `round-robin` 娓告爣銆?- Provider `/models` 鍋ュ悍妫€鏌ユ垚鍔熸椂浼氱紦瀛樻ā鍨?ID锛屽苟鍦?Provider 榛樿妯″瀷銆佹ā鍨嬪埆鍚嶇洰鏍囨ā鍨嬨€佹ā鍨嬫垚鏈厤缃腑浣滀负杈撳叆寤鸿锛涘缓璁笉闄愬埗鑷敱杈撳叆銆?- Provider 鍒楄〃浼氭樉绀虹紦瀛樻暟閲忋€佹洿鏂版椂闂淬€佽兘鍔涙爣绛句笌 `/models` 缂撳瓨璇佹嵁锛涚紦瀛樿緝鏃ф椂浠ヨ鍛婅壊灞曠ず锛屽彲鎵嬪姩鈥滃埛鏂版ā鍨嬧€濇垨鈥滄竻缂撳瓨鈥濄€?- Dashboard 浼氬熀浜?`/models` 缂撳瓨寮辨帹鏂?Provider 鑳藉姏鏍囩锛堝 `vision`銆乣tools`銆乣embeddings`銆乣audio`銆乣images`锛夈€俙embeddings`/`audio`/`images` endpoint 鐨勭湡瀹炶矾鐢变細浣跨敤璇ヨ瘉鎹仛鍊欓€夐绛涢€夛紱`vision`/`tools` 浠嶄富瑕佺敤浜庡睍绀轰笌妯℃嫙鍣ㄦ墜鍔ㄧ瓫閫夈€?- Provider 鍒楄〃浼氭彁绀鸿繃鏈?缂哄け妯″瀷缂撳瓨锛屽苟鏀寔涓€閿埛鏂拌繃鏈熺紦瀛橈紱鍒锋柊妯″瀷鏃朵細灞曠ず缂撳瓨鍙樺寲鎽樿銆?- Usage 鍖哄煙鎻愪緵鍩轰簬褰撳墠绛涢€夋棩蹇楃殑寤惰繜瓒嬪娍鍥惧拰 Provider 骞冲潎寤惰繜鍥俱€?- 妯″瀷鍒悕鍒楄〃涓庝竴閿瘖鏂細妫€鏌ラ噸澶嶅埆鍚嶃€佺粦瀹?Provider 鏄惁瀛樺湪/鍚敤/鏈?Key锛屼互鍙婄洰鏍囨ā鍨嬫槸鍚﹀懡涓 Provider 鐨?`/models` 缂撳瓨銆?

## 发版（GitHub Actions）

本机不必安装 Rust。推送 tag * 后由 Actions 打包 Windows 安装包并创建 Release。

- 流程说明：docs/release.md
- 证书 Secrets：certificates/README.md
- 本地打 tag：ash scripts/release.sh 0.1.0（默认不 push）
