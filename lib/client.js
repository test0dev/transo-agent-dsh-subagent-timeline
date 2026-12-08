window.__ModuleLoader__.load({
	id: "@transo/transo-subagent-timeline",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		let react_jsx_runtime = require("react/jsx-runtime");
		let react = require("react");
		let _deepseek_ai_dsh_client_store = require("@deepseek-ai/dsh-client-store");
		// src/client/delegation-definition.ts
		const MAX_FOLLOWUP_PREVIEW_CHARS = 72;
		/** Place the wait-anchored timeline card right after the latest `wait_agent` tool call, before any later step reply. */
		const WAIT_ANCHOR_SEQ_OFFSET = .5;
		function isTurnTailMounted(loc) {
			if (loc.kind !== "turn" && loc.kind !== "step") return false;
			return loc.turn.status === "closed" && loc.turn.end !== void 0;
		}
		/** Extract the owning parent Turn number from a Chat node location, if any. */
		function locationTurnNumber(loc) {
			if (loc.kind !== "turn" && loc.kind !== "step") return void 0;
			return loc.turn.turn;
		}
		/**
		* Whether the given parent Turn has a `wait_agent` anchor node in the Chat snapshot.
		* When true, inline rendering of that Turn's subagent timelines is owned by
		* `subagent-wait-anchor` (after `wait_agent` and before any final reply) instead
		* of the earlier spawn anchor or `conversation.chat.turnTail`.
		*/
		function turnHasWaitAnchor(chat, turn) {
			for (const node of chat.nodes.values()) {
				if (node.kind !== "subagent-wait-anchor") continue;
				if (locationTurnNumber(node.location) === turn) return true;
				if ("data" in node) {
					if (node.data?.turn === turn) return true;
				}
			}
			return false;
		}
		/** Collect all `subagent-delegation` payloads belonging to one parent Turn, ordered by seq. */
		function collectTurnDelegations(chat, turn) {
			const result = [];
			for (const node of chat.nodes.values()) {
				if (node.kind !== "subagent-delegation" || !("data" in node)) continue;
				if (locationTurnNumber(node.location) !== turn) continue;
				result.push(node.data);
			}
			result.sort((left, right) => left.seq - right.seq);
			return result;
		}
		function parseSendMessageArgs(raw) {
			if (typeof raw !== "string" || raw.trim() === "") return null;
			let parsed;
			try {
				parsed = JSON.parse(raw);
			} catch {
				return null;
			}
			if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
			const record = parsed;
			const agentId = typeof record.agent_id === "string" ? record.agent_id.trim() : "";
			if (agentId === "") return null;
			const single = (typeof record.message === "string" ? record.message : "").replace(/\s+/gu, " ").trim();
			const promptPreview = single === "" ? void 0 : single.length <= MAX_FOLLOWUP_PREVIEW_CHARS ? single : `${single.slice(0, 71).trimEnd()}…`;
			return {
				agentId,
				...promptPreview === void 0 ? {} : { promptPreview }
			};
		}
		/**
		* Fold parent `subagent/catalog` spawns and `send_message` follow-up calls into
		* per-turn delegation anchors.
		*
		* While the owning parent Turn is open, each anchor renders visibly in Chat Flow
		* at `groupTree: 'turn'`. Once `turn/end` arrives, visibility flips to `hidden`
		* so `conversation.chat.turnTail` renders the exact same turn's delegations
		* without duplication.
		*/
		const subagentDelegationDefinition = {
			kind: "subagent-delegation",
			target: "chat",
			match: (event) => {
				if (event.type === "subagent/catalog" && event.data?.childId !== void 0) return {
					id: `spawn:${String(event.data.childId)}:${String(event.seq)}`,
					role: "start"
				};
				if (event.type === "tool/call" && event.data?.name === "send_message") {
					const parsed = parseSendMessageArgs(event.data.arguments);
					if (parsed === null) return null;
					return {
						id: `followup:${parsed.agentId}:${String(event.seq)}`,
						role: "start"
					};
				}
				return null;
			},
			start: (_context, match) => {
				if (match.event.type === "subagent/catalog" && match.event.data?.childId !== void 0 && match.event.data.mode !== void 0) {
					const { childId, mode, label } = match.event.data;
					return {
						childId,
						seq: match.event.seq,
						time: match.event.time,
						kind: "spawn",
						mode,
						...label === void 0 ? {} : { label }
					};
				}
				if (match.event.type === "tool/call" && match.event.data?.name === "send_message") {
					const parsed = parseSendMessageArgs(match.event.data.arguments);
					if (parsed !== null) return {
						childId: parsed.agentId,
						seq: match.event.seq,
						time: match.event.time,
						kind: "followup",
						...parsed.promptPreview === void 0 ? {} : { promptPreview: parsed.promptPreview }
					};
				}
				throw new Error("subagent-delegation start requires subagent/catalog or send_message tool/call");
			},
			update: (context) => context.state,
			buildViewNode: (context) => {
				if (context.start === void 0 || context.state === void 0) return null;
				const visibility = isTurnTailMounted(context.start.location) ? "hidden" : "visible";
				return {
					key: context.key,
					kind: "subagent-delegation",
					id: context.id,
					target: "chat",
					anchorSeq: context.start.event.seq,
					location: context.start.location,
					visibility,
					groupTree: "turn",
					data: context.state
				};
			}
		};
		/**
		* Anchor a single-turn `wait_agent` pause inside Chat Flow at `latestWaitSeq + 0.5`.
		*
		* When a parent Turn spawns a subagent and blocks on `wait_agent` within the same
		* Turn, this anchor takes over inline timeline rendering so cards appear below the
		* model's handoff prose and `wait_agent` row — and remain above the final answer
		* after `turn/end` instead of jumping to `conversation.chat.turnTail`.
		*/
		const subagentWaitAnchorDefinition = {
			kind: "subagent-wait-anchor",
			target: "chat",
			match: (event) => {
				if (event.type === "tool/call" && event.data?.name === "wait_agent" && typeof event.data.turn === "number") return {
					id: `wait:${String(event.data.turn)}`,
					role: "start"
				};
				return null;
			},
			start: (_context, match) => {
				const turn = match.event.data?.turn ?? locationTurnNumber(match.location);
				if (turn === void 0) throw new Error("subagent-wait-anchor start requires a turn coordinate");
				return {
					turn,
					firstWaitSeq: match.event.seq,
					latestWaitSeq: match.event.seq
				};
			},
			update: (context, match) => {
				const nextSeq = match.event.seq;
				if (nextSeq <= context.state.latestWaitSeq && nextSeq >= context.state.firstWaitSeq) return context.state;
				return {
					turn: context.state.turn,
					firstWaitSeq: Math.min(context.state.firstWaitSeq, nextSeq),
					latestWaitSeq: Math.max(context.state.latestWaitSeq, nextSeq)
				};
			},
			buildViewNode: (context) => {
				if (context.start === void 0 || context.state === void 0) return null;
				return {
					key: context.key,
					kind: "subagent-wait-anchor",
					id: context.id,
					target: "chat",
					anchorSeq: context.state.latestWaitSeq + WAIT_ANCHOR_SEQ_OFFSET,
					location: context.start.location,
					visibility: "visible",
					groupTree: "turn",
					data: context.state
				};
			}
		};
		// src/client/locales.ts
		/** Localized copy for the standalone Transo subagent timeline and read-only views plugin. */
		const NS = "transoSubagentTimeline";
		const zh = {
			"loading.label": "正在加载子智能体…",
			"catalog.migrationRequired": "需要迁移",
			"readonly.badge": "只读",
			"timeline.region": "{label} 的工具调用",
			"timeline.openChild": "查看子会话",
			"timeline.openAside": "在侧栏查看",
			"timeline.openAside.aria": "在侧栏查看 {label}",
			"timeline.handlePending": "去处理",
			"timeline.status.running": "执行中",
			"timeline.status.completed": "已完成",
			"timeline.status.ended": "已结束",
			"timeline.status.pending": "等待你确认",
			"timeline.status.error": "暂时无法读取",
			"timeline.count.total": "累计 {count} 次工具调用",
			"timeline.count.loaded": "已加载 {count} 次工具调用",
			"timeline.count.breakdown": "{succeeded} 次成功，{running} 次执行中，{failed} 次失败",
			"timeline.empty": "已接到任务，等待首次工具调用",
			"timeline.external": "外部执行，暂无本地工具记录",
			"timeline.loadOlder": "加载更早的工具调用",
			"timeline.loadingOlder": "正在加载更早记录…",
			"timeline.reload": "重新加载",
			"timeline.batch.fallbackTitle": "工具调用步骤",
			"timeline.batch.failedCount": "{count} 次失败",
			"timeline.batch.activeMany": "{count} 次调用正在执行",
			"timeline.batch.activeOne": "正在执行：{detail}",
			"timeline.cat.webSearch": "搜索了 {count} 次",
			"timeline.cat.webFetch": "读取了 {count} 个网页",
			"timeline.cat.command": "执行了 {count} 条命令",
			"timeline.cat.read": "读取了 {count} 个文件",
			"timeline.cat.readImage": "查看了 {count} 张图",
			"timeline.cat.glob": "查找了 {count} 次文件",
			"timeline.cat.write": "修改了 {count} 个文件",
			"timeline.cat.code": "运行了 {count} 次代码",
			"timeline.cat.other": "调用了 {count} 次工具",
			"timeline.cat.sep": "，",
			"timeline.call.preparing": "准备中",
			"timeline.call.running": "执行中",
			"timeline.call.ok": "成功",
			"timeline.call.error": "失败",
			"timeline.call.interrupted": "已中断",
			"timeline.call.argsLabel": "调用参数",
			"timeline.call.argsMissing": "较早记录尚未加载",
			"timeline.call.argsEmpty": "无参数",
			"timeline.call.resultLabel": "工具结果",
			"timeline.call.resultWithMeta": "工具结果 · {status} · {time}",
			"timeline.call.waitingResult": "等待工具返回…",
			"timeline.call.emptyResult": "无输出内容",
			"timeline.call.expandOutput": "展开完整内容",
			"timeline.call.collapseOutput": "收起内容",
			"timeline.followupBadge": "追问",
			"timeline.status.returned": "已返回",
			"timeline.count.slice": "本次 {count} 次工具调用"
		};
		const en = {
			"loading.label": "Loading subagents…",
			"catalog.migrationRequired": "Migration required",
			"readonly.badge": "Read-only",
			"timeline.region": "Tool calls for {label}",
			"timeline.openChild": "View child session",
			"timeline.openAside": "View in sidebar",
			"timeline.openAside.aria": "View {label} in sidebar",
			"timeline.handlePending": "Review",
			"timeline.status.running": "Running",
			"timeline.status.completed": "Completed",
			"timeline.status.ended": "Ended",
			"timeline.status.pending": "Needs your confirmation",
			"timeline.status.error": "Unable to load",
			"timeline.count.total": "{count} tool calls",
			"timeline.count.loaded": "{count} loaded tool calls",
			"timeline.count.breakdown": "{succeeded} succeeded, {running} running, {failed} failed",
			"timeline.empty": "Task received, waiting for first tool call",
			"timeline.external": "External execution with no local tool log",
			"timeline.loadOlder": "Load earlier tool calls",
			"timeline.loadingOlder": "Loading earlier records…",
			"timeline.reload": "Reload",
			"timeline.batch.fallbackTitle": "Tool execution step",
			"timeline.batch.failedCount": "{count} failed",
			"timeline.batch.activeMany": "{count} calls running",
			"timeline.batch.activeOne": "Running: {detail}",
			"timeline.cat.webSearch": "{count} searches",
			"timeline.cat.webFetch": "{count} web pages",
			"timeline.cat.command": "{count} commands",
			"timeline.cat.read": "{count} file reads",
			"timeline.cat.readImage": "{count} images",
			"timeline.cat.glob": "{count} file lookups",
			"timeline.cat.write": "{count} file edits",
			"timeline.cat.code": "{count} code runs",
			"timeline.cat.other": "{count} tool calls",
			"timeline.cat.sep": ", ",
			"timeline.call.preparing": "Preparing",
			"timeline.call.running": "Running",
			"timeline.call.ok": "Succeeded",
			"timeline.call.error": "Failed",
			"timeline.call.interrupted": "Interrupted",
			"timeline.call.argsLabel": "Arguments",
			"timeline.call.argsMissing": "Earlier record not loaded yet",
			"timeline.call.argsEmpty": "No arguments",
			"timeline.call.resultLabel": "Tool result",
			"timeline.call.resultWithMeta": "Tool result · {status} · {time}",
			"timeline.call.waitingResult": "Waiting for tool result…",
			"timeline.call.emptyResult": "No output",
			"timeline.call.expandOutput": "Show full output",
			"timeline.call.collapseOutput": "Collapse output",
			"timeline.followupBadge": "Follow-up",
			"timeline.status.returned": "Returned",
			"timeline.count.slice": "{count} calls this round"
		};
		const ja = {
			"loading.label": "サブエージェントを読み込み中…",
			"catalog.migrationRequired": "移行が必要です",
			"readonly.badge": "読み取り専用",
			"timeline.region": "{label} のツール呼び出し",
			"timeline.openChild": "子セッションを表示",
			"timeline.openAside": "サイドバーで表示",
			"timeline.openAside.aria": "{label} をサイドバーで表示",
			"timeline.handlePending": "確認する",
			"timeline.status.running": "実行中",
			"timeline.status.completed": "完了",
			"timeline.status.ended": "終了",
			"timeline.status.pending": "確認待ち",
			"timeline.status.error": "読み込めません",
			"timeline.count.total": "ツール呼び出し {count} 回",
			"timeline.count.loaded": "読み込み済み {count} 回",
			"timeline.count.breakdown": "成功 {succeeded}、実行中 {running}、失敗 {failed}",
			"timeline.empty": "タスクを受信しました。最初のツール呼び出しを待機中",
			"timeline.external": "外部実行のためローカルツール記録はありません",
			"timeline.loadOlder": "以前のツール呼び出しを読み込む",
			"timeline.loadingOlder": "以前の記録を読み込み中…",
			"timeline.reload": "再読み込み",
			"timeline.batch.fallbackTitle": "ツール実行ステップ",
			"timeline.batch.failedCount": "{count} 回失敗",
			"timeline.batch.activeMany": "{count} 件を実行中",
			"timeline.batch.activeOne": "実行中：{detail}",
			"timeline.cat.webSearch": "検索 {count} 回",
			"timeline.cat.webFetch": "ページ取得 {count} 件",
			"timeline.cat.command": "コマンド {count} 件",
			"timeline.cat.read": "ファイル読み取り {count} 件",
			"timeline.cat.readImage": "画像 {count} 件",
			"timeline.cat.glob": "ファイル検索 {count} 回",
			"timeline.cat.write": "ファイル編集 {count} 件",
			"timeline.cat.code": "コード実行 {count} 回",
			"timeline.cat.other": "ツール呼び出し {count} 回",
			"timeline.cat.sep": "、",
			"timeline.call.preparing": "準備中",
			"timeline.call.running": "実行中",
			"timeline.call.ok": "成功",
			"timeline.call.error": "失敗",
			"timeline.call.interrupted": "中断",
			"timeline.call.argsLabel": "引数",
			"timeline.call.argsMissing": "以前の記録はまだ読み込まれていません",
			"timeline.call.argsEmpty": "引数なし",
			"timeline.call.resultLabel": "ツール結果",
			"timeline.call.resultWithMeta": "ツール結果 · {status} · {time}",
			"timeline.call.waitingResult": "結果を待機中…",
			"timeline.call.emptyResult": "出力なし",
			"timeline.call.expandOutput": "全文を表示",
			"timeline.call.collapseOutput": "折りたたむ",
			"timeline.followupBadge": "追加質問",
			"timeline.status.returned": "返答済み",
			"timeline.count.slice": "今回 {count} 回"
		};
		const es = {
			"loading.label": "Cargando subagentes…",
			"catalog.migrationRequired": "Migración requerida",
			"readonly.badge": "Solo lectura",
			"timeline.region": "Llamadas de herramientas de {label}",
			"timeline.openChild": "Ver sesión secundaria",
			"timeline.openAside": "Ver en la barra lateral",
			"timeline.openAside.aria": "Ver {label} en la barra lateral",
			"timeline.handlePending": "Revisar",
			"timeline.status.running": "En ejecución",
			"timeline.status.completed": "Completado",
			"timeline.status.ended": "Finalizado",
			"timeline.status.pending": "Requiere confirmación",
			"timeline.status.error": "No se puede cargar",
			"timeline.count.total": "{count} llamadas de herramientas",
			"timeline.count.loaded": "{count} llamadas cargadas",
			"timeline.count.breakdown": "{succeeded} exitosas, {running} en ejecución, {failed} fallidas",
			"timeline.empty": "Tarea recibida, esperando la primera llamada",
			"timeline.external": "Ejecución externa sin registro local de herramientas",
			"timeline.loadOlder": "Cargar llamadas anteriores",
			"timeline.loadingOlder": "Cargando registros anteriores…",
			"timeline.reload": "Recargar",
			"timeline.batch.fallbackTitle": "Paso de ejecución",
			"timeline.batch.failedCount": "{count} fallidas",
			"timeline.batch.activeMany": "{count} llamadas en ejecución",
			"timeline.batch.activeOne": "Ejecutando: {detail}",
			"timeline.cat.webSearch": "{count} búsquedas",
			"timeline.cat.webFetch": "{count} páginas web",
			"timeline.cat.command": "{count} comandos",
			"timeline.cat.read": "{count} lecturas de archivo",
			"timeline.cat.readImage": "{count} imágenes",
			"timeline.cat.glob": "{count} búsquedas de archivos",
			"timeline.cat.write": "{count} ediciones de archivo",
			"timeline.cat.code": "{count} ejecuciones de código",
			"timeline.cat.other": "{count} llamadas de herramientas",
			"timeline.cat.sep": ", ",
			"timeline.call.preparing": "Preparando",
			"timeline.call.running": "En ejecución",
			"timeline.call.ok": "Correcto",
			"timeline.call.error": "Error",
			"timeline.call.interrupted": "Interrumpido",
			"timeline.call.argsLabel": "Argumentos",
			"timeline.call.argsMissing": "Registro anterior aún no cargado",
			"timeline.call.argsEmpty": "Sin argumentos",
			"timeline.call.resultLabel": "Resultado",
			"timeline.call.resultWithMeta": "Resultado · {status} · {time}",
			"timeline.call.waitingResult": "Esperando resultado…",
			"timeline.call.emptyResult": "Sin salida",
			"timeline.call.expandOutput": "Mostrar salida completa",
			"timeline.call.collapseOutput": "Contraer salida",
			"timeline.followupBadge": "Seguimiento",
			"timeline.status.returned": "Devuelto",
			"timeline.count.slice": "{count} llamadas en esta ronda"
		};
		const fr = {
			"loading.label": "Chargement des sous-agents…",
			"catalog.migrationRequired": "Migration requise",
			"readonly.badge": "Lecture seule",
			"timeline.region": "Appels d’outils pour {label}",
			"timeline.openChild": "Voir la session enfant",
			"timeline.openAside": "Voir dans la barre latérale",
			"timeline.openAside.aria": "Voir {label} dans la barre latérale",
			"timeline.handlePending": "Examiner",
			"timeline.status.running": "En cours",
			"timeline.status.completed": "Terminé",
			"timeline.status.ended": "Achevé",
			"timeline.status.pending": "Confirmation requise",
			"timeline.status.error": "Chargement impossible",
			"timeline.count.total": "{count} appels d’outils",
			"timeline.count.loaded": "{count} appels chargés",
			"timeline.count.breakdown": "{succeeded} réussis, {running} en cours, {failed} échoués",
			"timeline.empty": "Tâche reçue, en attente du premier appel d’outil",
			"timeline.external": "Exécution externe sans journal local d’outils",
			"timeline.loadOlder": "Charger les appels précédents",
			"timeline.loadingOlder": "Chargement des appels précédents…",
			"timeline.reload": "Recharger",
			"timeline.batch.fallbackTitle": "Étape d’exécution",
			"timeline.batch.failedCount": "{count} échecs",
			"timeline.batch.activeMany": "{count} appels en cours",
			"timeline.batch.activeOne": "En cours : {detail}",
			"timeline.cat.webSearch": "{count} recherches",
			"timeline.cat.webFetch": "{count} pages web",
			"timeline.cat.command": "{count} commandes",
			"timeline.cat.read": "{count} lectures de fichiers",
			"timeline.cat.readImage": "{count} images",
			"timeline.cat.glob": "{count} recherches de fichiers",
			"timeline.cat.write": "{count} modifications de fichiers",
			"timeline.cat.code": "{count} exécutions de code",
			"timeline.cat.other": "{count} appels d’outils",
			"timeline.cat.sep": ", ",
			"timeline.call.preparing": "Préparation",
			"timeline.call.running": "En cours",
			"timeline.call.ok": "Réussi",
			"timeline.call.error": "Échec",
			"timeline.call.interrupted": "Interrompu",
			"timeline.call.argsLabel": "Arguments",
			"timeline.call.argsMissing": "Enregistrement précédent non chargé",
			"timeline.call.argsEmpty": "Aucun argument",
			"timeline.call.resultLabel": "Résultat",
			"timeline.call.resultWithMeta": "Résultat · {status} · {time}",
			"timeline.call.waitingResult": "En attente du résultat…",
			"timeline.call.emptyResult": "Aucune sortie",
			"timeline.call.expandOutput": "Afficher toute la sortie",
			"timeline.call.collapseOutput": "Réduire la sortie",
			"timeline.followupBadge": "Suivi",
			"timeline.status.returned": "Retourné",
			"timeline.count.slice": "{count} appels ce tour"
		};
		const de = {
			"loading.label": "Subagenten werden geladen…",
			"catalog.migrationRequired": "Migration erforderlich",
			"readonly.badge": "Schreibgeschützt",
			"timeline.region": "Tool-Aufrufe für {label}",
			"timeline.openChild": "Untergeordnete Sitzung anzeigen",
			"timeline.openAside": "In der Seitenleiste anzeigen",
			"timeline.openAside.aria": "{label} in der Seitenleiste anzeigen",
			"timeline.handlePending": "Prüfen",
			"timeline.status.running": "Läuft",
			"timeline.status.completed": "Abgeschlossen",
			"timeline.status.ended": "Beendet",
			"timeline.status.pending": "Bestätigung erforderlich",
			"timeline.status.error": "Laden fehlgeschlagen",
			"timeline.count.total": "{count} Tool-Aufrufe",
			"timeline.count.loaded": "{count} geladene Tool-Aufrufe",
			"timeline.count.breakdown": "{succeeded} erfolgreich, {running} laufend, {failed} fehlgeschlagen",
			"timeline.empty": "Aufgabe erhalten, warte auf ersten Tool-Aufruf",
			"timeline.external": "Externe Ausführung ohne lokales Tool-Protokoll",
			"timeline.loadOlder": "Frühere Tool-Aufrufe laden",
			"timeline.loadingOlder": "Frühere Einträge werden geladen…",
			"timeline.reload": "Neu laden",
			"timeline.batch.fallbackTitle": "Ausführungsschritt",
			"timeline.batch.failedCount": "{count} fehlgeschlagen",
			"timeline.batch.activeMany": "{count} Aufrufe aktiv",
			"timeline.batch.activeOne": "Aktiv: {detail}",
			"timeline.cat.webSearch": "{count} Suchen",
			"timeline.cat.webFetch": "{count} Webseiten",
			"timeline.cat.command": "{count} Befehle",
			"timeline.cat.read": "{count} Datei-Lesevorgänge",
			"timeline.cat.readImage": "{count} Bilder",
			"timeline.cat.glob": "{count} Dateisuchen",
			"timeline.cat.write": "{count} Dateiänderungen",
			"timeline.cat.code": "{count} Code-Ausführungen",
			"timeline.cat.other": "{count} Tool-Aufrufe",
			"timeline.cat.sep": ", ",
			"timeline.call.preparing": "Wird vorbereitet",
			"timeline.call.running": "Läuft",
			"timeline.call.ok": "Erfolgreich",
			"timeline.call.error": "Fehlgeschlagen",
			"timeline.call.interrupted": "Unterbrochen",
			"timeline.call.argsLabel": "Argumente",
			"timeline.call.argsMissing": "Früherer Eintrag noch nicht geladen",
			"timeline.call.argsEmpty": "Keine Argumente",
			"timeline.call.resultLabel": "Tool-Ergebnis",
			"timeline.call.resultWithMeta": "Tool-Ergebnis · {status} · {time}",
			"timeline.call.waitingResult": "Warte auf Tool-Ergebnis…",
			"timeline.call.emptyResult": "Keine Ausgabe",
			"timeline.call.expandOutput": "Vollständige Ausgabe anzeigen",
			"timeline.call.collapseOutput": "Ausgabe ausblenden",
			"timeline.followupBadge": "Rückfrage",
			"timeline.status.returned": "Zurückgemeldet",
			"timeline.count.slice": "{count} Aufrufe in dieser Runde"
		};
		const ru = {
			"loading.label": "Загрузка субагентов…",
			"catalog.migrationRequired": "Требуется миграция",
			"readonly.badge": "Только чтение",
			"timeline.region": "Вызовы инструментов: {label}",
			"timeline.openChild": "Открыть дочерний сеанс",
			"timeline.openAside": "Открыть в боковой панели",
			"timeline.openAside.aria": "Открыть {label} в боковой панели",
			"timeline.handlePending": "Проверить",
			"timeline.status.running": "Выполняется",
			"timeline.status.completed": "Завершено",
			"timeline.status.ended": "Остановлено",
			"timeline.status.pending": "Требуется подтверждение",
			"timeline.status.error": "Не удалось загрузить",
			"timeline.count.total": "Вызовов инструментов: {count}",
			"timeline.count.loaded": "Загружено вызовов: {count}",
			"timeline.count.breakdown": "успешно: {succeeded}, выполняется: {running}, ошибок: {failed}",
			"timeline.empty": "Задача получена, ожидание первого вызова инструмента",
			"timeline.external": "Внешнее выполнение без локального журнала инструментов",
			"timeline.loadOlder": "Загрузить более ранние вызовы",
			"timeline.loadingOlder": "Загрузка ранних записей…",
			"timeline.reload": "Повторить",
			"timeline.batch.fallbackTitle": "Шаг выполнения",
			"timeline.batch.failedCount": "ошибок: {count}",
			"timeline.batch.activeMany": "Выполняется вызовов: {count}",
			"timeline.batch.activeOne": "Выполняется: {detail}",
			"timeline.cat.webSearch": "поисков: {count}",
			"timeline.cat.webFetch": "веб-страниц: {count}",
			"timeline.cat.command": "команд: {count}",
			"timeline.cat.read": "чтений файлов: {count}",
			"timeline.cat.readImage": "изображений: {count}",
			"timeline.cat.glob": "поисков файлов: {count}",
			"timeline.cat.write": "правок файлов: {count}",
			"timeline.cat.code": "запусков кода: {count}",
			"timeline.cat.other": "вызовов: {count}",
			"timeline.cat.sep": ", ",
			"timeline.call.preparing": "Подготовка",
			"timeline.call.running": "Выполняется",
			"timeline.call.ok": "Успешно",
			"timeline.call.error": "Ошибка",
			"timeline.call.interrupted": "Прервано",
			"timeline.call.argsLabel": "Аргументы",
			"timeline.call.argsMissing": "Более ранняя запись ещё не загружена",
			"timeline.call.argsEmpty": "Нет аргументов",
			"timeline.call.resultLabel": "Результат",
			"timeline.call.resultWithMeta": "Результат · {status} · {time}",
			"timeline.call.waitingResult": "Ожидание результата…",
			"timeline.call.emptyResult": "Нет вывода",
			"timeline.call.expandOutput": "Показать полностью",
			"timeline.call.collapseOutput": "Свернуть",
			"timeline.followupBadge": "Уточнение",
			"timeline.status.returned": "Ответ получен",
			"timeline.count.slice": "Вызовов за шаг: {count}"
		};
		const pt = {
			"loading.label": "Carregando subagentes…",
			"catalog.migrationRequired": "Migração necessária",
			"readonly.badge": "Somente leitura",
			"timeline.region": "Chamadas de ferramentas de {label}",
			"timeline.openChild": "Ver sessão filha",
			"timeline.openAside": "Ver na barra lateral",
			"timeline.openAside.aria": "Ver {label} na barra lateral",
			"timeline.handlePending": "Revisar",
			"timeline.status.running": "Em execução",
			"timeline.status.completed": "Concluído",
			"timeline.status.ended": "Encerrado",
			"timeline.status.pending": "Requer confirmação",
			"timeline.status.error": "Não foi possível carregar",
			"timeline.count.total": "{count} chamadas de ferramentas",
			"timeline.count.loaded": "{count} chamadas carregadas",
			"timeline.count.breakdown": "{succeeded} concluídas, {running} em execução, {failed} falhas",
			"timeline.empty": "Tarefa recebida, aguardando a primeira chamada",
			"timeline.external": "Execução externa sem registro local de ferramentas",
			"timeline.loadOlder": "Carregar chamadas anteriores",
			"timeline.loadingOlder": "Carregando registros anteriores…",
			"timeline.reload": "Recarregar",
			"timeline.batch.fallbackTitle": "Etapa de execução",
			"timeline.batch.failedCount": "{count} falhas",
			"timeline.batch.activeMany": "{count} chamadas em execução",
			"timeline.batch.activeOne": "Executando: {detail}",
			"timeline.cat.webSearch": "{count} buscas",
			"timeline.cat.webFetch": "{count} páginas web",
			"timeline.cat.command": "{count} comandos",
			"timeline.cat.read": "{count} leituras de arquivo",
			"timeline.cat.readImage": "{count} imagens",
			"timeline.cat.glob": "{count} buscas de arquivos",
			"timeline.cat.write": "{count} edições de arquivo",
			"timeline.cat.code": "{count} execuções de código",
			"timeline.cat.other": "{count} chamadas",
			"timeline.cat.sep": ", ",
			"timeline.call.preparing": "Preparando",
			"timeline.call.running": "Em execução",
			"timeline.call.ok": "Sucesso",
			"timeline.call.error": "Erro",
			"timeline.call.interrupted": "Interrompido",
			"timeline.call.argsLabel": "Argumentos",
			"timeline.call.argsMissing": "Registro anterior ainda não carregado",
			"timeline.call.argsEmpty": "Sem argumentos",
			"timeline.call.resultLabel": "Resultado",
			"timeline.call.resultWithMeta": "Resultado · {status} · {time}",
			"timeline.call.waitingResult": "Aguardando resultado…",
			"timeline.call.emptyResult": "Sem saída",
			"timeline.call.expandOutput": "Mostrar saída completa",
			"timeline.call.collapseOutput": "Recolher saída",
			"timeline.followupBadge": "Acompanhamento",
			"timeline.status.returned": "Retornado",
			"timeline.count.slice": "{count} chamadas nesta rodada"
		};
		// src/client/SubagentReadOnlyViews.tsx
		/** Null composer returning zero height so read-only subagent views hide the bottom input bar. */
		function SubagentReadOnlyComposer() {
			return null;
		}
		/** Full-page session header read-only badge rendered on subagent sessions. */
		function SubagentReadOnlyBadge({ sessionId, useSession, useSessions, t }) {
			const boundSubagent = useSession((session) => session.subagent !== null);
			if (!(useSessions((state) => state.byId[sessionId]?.origin === "subagent") || boundSubagent)) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
				tone: "neutral",
				className: "tst-readonly-tag",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconShieldOutlineRegular, { size: 12 }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("readonly.badge") })]
			});
		}
		function FixedChatConversationView(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: props.renderSlot("conversation.session", { view: "chat" }) });
		}
		/** Right-sidebar child conversation panel with compact read-only header bar. */
		function SubagentSidebarPanel({ sessionId, useSession, useConversation, useSessions, renderFactorySlot, t }) {
			const session = useSession((value) => value);
			const shellPhase = useConversation((value) => value).activeTargets.size > 0 || !session.blank && !session.awaitingFirstTurn || session.running ? "active" : session.promptAttempted ? "engaging" : "blank";
			const summary = useSessions((state) => state.byId[sessionId]);
			const summaryBlank = summary?.blank;
			const settling = shellPhase === "blank" && session.openState === "loading" && summaryBlank !== true;
			const hero = shellPhase === "blank" && (session.openState === "open" || summaryBlank === true);
			const phase = settling ? "settling" : hero ? "hero" : "active";
			const title = summary?.projectionValues?.subagent?.label ?? summary?.displayTitle ?? sessionId;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "tst-sidebar-panel",
				children: [session.subagent !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "tst-sidebar-header",
					"data-sidebar-subagent-readonly": "",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "tst-sidebar-icon",
							"aria-hidden": "true",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconAgentPresetOutlineRegular, { size: 14 })
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "tst-sidebar-title",
							children: title
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
							tone: "neutral",
							className: "tst-readonly-tag",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconShieldOutlineRegular, { size: 12 }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("readonly.badge") })]
						})
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "tst-sidebar-content",
					children: renderFactorySlot("conversation.content", {
						variant: "embedded",
						phase,
						hero
					}, { slots: { views: FixedChatConversationView } })
				})]
			});
		}
		// src/client/timeline-model.ts
		const TARGET_KEYS = [
			"title",
			"description",
			"task",
			"command",
			"cmd",
			"query",
			"queries",
			"url",
			"uri",
			"file_path",
			"path",
			"pattern",
			"target",
			"name"
		];
		const MAX_HEADING_CHARS = 96;
		const MAX_PREVIEW_CHARS = 140;
		const MAX_OUTPUT_PREVIEW_CHARS = 2e3;
		const RESULT_FIELD_KEYS = [
			"summary",
			"message",
			"error",
			"reason",
			"title",
			"path",
			"file_path",
			"stdout",
			"status"
		];
		const STRUCTURAL_PUNCTUATION_LINE = /^[\s{}[\],:"`\-=_]+$/u;
		const XML_WRAPPER_TAG_LINE = /^<\/?[a-zA-Z_][\w:-]*(?:\s+[^>]*)?>$/u;
		const JSON_PROPERTY_LINE = /^"[^"]+"\s*:/u;
		function classifyToolCategory(name) {
			if (name === "web_search") return "webSearch";
			if (name === "web_fetch") return "webFetch";
			if (name === "read") return "read";
			if (name === "read_image") return "readImage";
			if (name === "glob" || name === "grep" || name.endsWith("_inspect")) return "glob";
			if (name === "write" || name === "edit" || name === "apply_patch") return "write";
			if (name === "run_code") return "code";
			if (name === "bash" || name === "pwsh" || name === "exec_command" || name === "write_stdin" || name.startsWith("terminal_")) return "command";
			return "other";
		}
		function formatClock(time) {
			if (!Number.isFinite(time) || time <= 0) return "";
			const date = new Date(time);
			return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
		}
		function truncateLine(text, maxChars) {
			const single = text.replace(/\s+/gu, " ").trim();
			if (single.length <= maxChars) return single;
			return `${single.slice(0, maxChars - 1).trimEnd()}…`;
		}
		function firstNonEmptyLine(text, maxChars) {
			for (const line of text.split(/\r?\n/u)) {
				const trimmed = line.trim();
				if (trimmed !== "") return truncateLine(trimmed, maxChars);
			}
			return "";
		}
		function isNoisePreviewLine(line) {
			return STRUCTURAL_PUNCTUATION_LINE.test(line) || XML_WRAPPER_TAG_LINE.test(line) || JSON_PROPERTY_LINE.test(line);
		}
		function extractJsonShortResult(trimmed) {
			if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return void 0;
			let parsed;
			try {
				parsed = JSON.parse(trimmed);
			} catch {
				return;
			}
			if (Array.isArray(parsed)) {
				const firstString = parsed.find((item) => typeof item === "string" && item.trim() !== "");
				return firstString === void 0 ? "" : truncateLine(firstString, MAX_PREVIEW_CHARS);
			}
			const record = parsed;
			for (const key of RESULT_FIELD_KEYS) {
				const value = record[key];
				if (typeof value === "string" && value.trim() !== "") return truncateLine(value, MAX_PREVIEW_CHARS);
			}
			return "";
		}
		function extractShortResult(outputText) {
			const trimmed = outputText.trim();
			if (trimmed === "") return "";
			const jsonPreview = extractJsonShortResult(trimmed);
			if (jsonPreview !== void 0) return jsonPreview;
			for (const line of outputText.split(/\r?\n/u)) {
				const candidate = line.trim();
				if (candidate === "" || isNoisePreviewLine(candidate)) continue;
				return truncateLine(candidate, MAX_PREVIEW_CHARS);
			}
			return "";
		}
		function extractTarget(args) {
			for (const key of TARGET_KEYS) {
				if (!args.has(key)) continue;
				const prefix = args.textPrefix(key, MAX_PREVIEW_CHARS);
				if (prefix !== void 0 && prefix.trim() !== "") return truncateLine(prefix, MAX_PREVIEW_CHARS);
				const raw = args.value(key);
				if (Array.isArray(raw) && raw.every((item) => typeof item === "string")) {
					const joined = raw.join(", ");
					if (joined.trim() !== "") return truncateLine(joined, MAX_PREVIEW_CHARS);
				}
			}
			return "";
		}
		function formatInputText(argsRaw) {
			const trimmed = argsRaw.trim();
			if (trimmed === "") return "";
			try {
				return JSON.stringify(JSON.parse(trimmed), null, 2);
			} catch {
				return trimmed;
			}
		}
		function extractOutputText(block) {
			const parts = [];
			for (const item of block.content) if (item.type === "text" && "text" in item && typeof item.text === "string" && item.text.trim() !== "") parts.push(item.text);
			else if (item.type === "image" && "attachment" in item) parts.push(item.attachment.name ? `[image: ${item.attachment.name}]` : "[image]");
			if (parts.length > 0) return parts.join("\n");
			if (block.error !== void 0) return block.error.reason ? `${block.error.name}: ${block.error.reason}` : block.error.name;
			return "";
		}
		function projectToolBlock(block) {
			if (!("kind" in block)) {
				const status = block.phase === "preparing" ? "preparing" : "running";
				const raw = block.phase === "start" ? block.argsRaw : "";
				return {
					callId: block.callId,
					...block.parentCallId === void 0 ? {} : { parentCallId: block.parentCallId },
					toolName: block.name,
					category: classifyToolCategory(block.name),
					status,
					committed: status !== "preparing",
					startedAt: block.time,
					target: extractTarget(block.args),
					argsMissing: false,
					inputText: formatInputText(raw),
					outputText: "",
					outputPreview: "",
					outputTruncated: false,
					shortResult: ""
				};
			}
			const status = block.error?.code === "interrupted" ? "interrupted" : block.isError ? "error" : "ok";
			const toolName = block.call?.name ?? block.name;
			const outputText = extractOutputText(block);
			const outputTruncated = outputText.length > MAX_OUTPUT_PREVIEW_CHARS;
			const outputPreview = outputTruncated ? `${outputText.slice(0, MAX_OUTPUT_PREVIEW_CHARS).trimEnd()}…` : outputText;
			return {
				callId: block.callId,
				...block.parentCallId === void 0 ? {} : { parentCallId: block.parentCallId },
				toolName,
				category: classifyToolCategory(toolName),
				status,
				committed: true,
				startedAt: block.callTime ?? block.time,
				endedAt: block.time,
				target: extractTarget(block.args),
				argsMissing: block.call === null,
				inputText: block.call === null ? "" : formatInputText(block.call.argsRaw),
				outputText,
				outputPreview,
				outputTruncated,
				shortResult: extractShortResult(outputText)
			};
		}
		function batchGroupId(node) {
			const { location } = node;
			if (location.kind === "step") return `t${location.turn.turn}:s${location.step.step}`;
			if (location.kind === "turn") return `t${location.turn.turn}`;
			return `seq:${node.anchorSeq}`;
		}
		function extractPublicProgress(node) {
			for (const block of node.data.blocks) {
				if (block.kind !== "text" || !("text" in block)) continue;
				const line = firstNonEmptyLine(block.text, MAX_HEADING_CHARS);
				if (line !== "") return line;
			}
			return "";
		}
		function buildSubagentTimelineModel(chat, ownStartSeq, slice) {
			const seenCalls = /* @__PURE__ */ new Set();
			const groupToBatch = /* @__PURE__ */ new Map();
			const orderedBatches = [];
			const pendingHeadingByGroup = /* @__PURE__ */ new Map();
			const inSlice = (startedAt) => {
				if (slice === void 0) return true;
				if (slice.startTime !== void 0 && startedAt < slice.startTime) return false;
				if (slice.endTime !== void 0 && startedAt >= slice.endTime) return false;
				return true;
			};
			const appendCall = (groupId, block) => {
				if (!seenCalls.has(block.callId)) {
					seenCalls.add(block.callId);
					const item = projectToolBlock(block);
					if (inSlice(item.startedAt)) {
						let batch = groupToBatch.get(groupId);
						if (batch === void 0) {
							const heading = pendingHeadingByGroup.get(groupId);
							batch = {
								key: groupId,
								...heading === void 0 || heading === "" ? {} : { heading },
								startedAt: item.startedAt,
								calls: []
							};
							groupToBatch.set(groupId, batch);
							orderedBatches.push(batch);
						}
						batch.calls.push(item);
					}
				}
				for (const nested of block.subCalls) appendCall(groupId, nested);
			};
			for (const nodeKey of chat.order) {
				const node = chat.nodes.get(nodeKey);
				if (node === void 0) continue;
				if (ownStartSeq !== void 0 && node.anchorSeq < ownStartSeq) continue;
				if (node.kind === "assistant-step" && "data" in node && "blocks" in node.data) {
					const heading = extractPublicProgress(node);
					if (heading !== "") {
						const groupId = batchGroupId(node);
						const existing = groupToBatch.get(groupId);
						if (existing === void 0) pendingHeadingByGroup.set(groupId, heading);
						else if (existing.heading === void 0) existing.heading = heading;
					}
					continue;
				}
				if (node.kind === "tool-call" && "data" in node && "root" in node.data) appendCall(batchGroupId(node), node.data.root);
			}
			let loadedCommitted = 0;
			let succeeded = 0;
			let running = 0;
			let failed = 0;
			return {
				batches: orderedBatches.map((batch) => {
					const categoryOrder = [];
					const categoryMap = /* @__PURE__ */ new Map();
					let failedCount = 0;
					let activeCount = 0;
					let activeDetail = "";
					let settledPreview = "";
					let latestEndedAt = -Infinity;
					for (const call of batch.calls) {
						if (call.committed) {
							loadedCommitted++;
							if (!categoryMap.has(call.category)) categoryOrder.push(call.category);
							categoryMap.set(call.category, (categoryMap.get(call.category) ?? 0) + 1);
						}
						if (call.status === "running" || call.status === "preparing") {
							activeCount++;
							if (call.status === "running") running++;
							if (call.target !== "") activeDetail = call.target;
							else if (activeDetail === "" && call.toolName !== "") activeDetail = call.toolName;
						} else if (call.status === "error" || call.status === "interrupted") {
							failedCount++;
							failed++;
							const endTime = call.endedAt ?? 0;
							if (endTime >= latestEndedAt && call.shortResult !== "") {
								latestEndedAt = endTime;
								settledPreview = call.shortResult;
							}
						} else {
							succeeded++;
							const endTime = call.endedAt ?? 0;
							if (endTime >= latestEndedAt && call.shortResult !== "") {
								latestEndedAt = endTime;
								settledPreview = call.shortResult;
							}
						}
					}
					return {
						key: batch.key,
						...batch.heading === void 0 ? {} : { heading: batch.heading },
						startedAt: batch.startedAt,
						calls: batch.calls,
						categoryCounts: categoryOrder.map((category) => ({
							category,
							count: categoryMap.get(category) ?? 0
						})),
						failedCount,
						activeCount,
						activeDetail,
						settledPreview
					};
				}),
				loadedCommitted,
				succeeded,
				running,
				failed
			};
		}
		// src/client/turn-continuity.ts
		function nodeTurnInfo(node) {
			const location = node.location;
			if (location.kind !== "turn" && location.kind !== "step") return void 0;
			const end = location.turn.end;
			const reasonKind = typeof end?.data?.reason?.kind === "string" ? end.data.reason.kind : void 0;
			return {
				turn: location.turn.turn,
				...location.kind === "step" ? { step: location.step.step } : {},
				...reasonKind === void 0 ? {} : { endReasonKind: reasonKind }
			};
		}
		function isSubagentWakeupSource(source, knownChildIds) {
			if (typeof source !== "object" || source === null || Array.isArray(source)) return false;
			const record = source;
			const kind = record.kind;
			if (kind === "subagent-settled") return true;
			if (kind !== "agent-message") return false;
			const senderId = typeof record.senderSessionId === "string" ? record.senderSessionId : void 0;
			if (senderId === void 0 || knownChildIds === void 0) return true;
			return knownChildIds.has(senderId);
		}
		function isAbnormalEndReason(reasonKind) {
			return reasonKind === "aborted" || reasonKind === "interrupted" || reasonKind === "error";
		}
		/**
		* Derive footer suppression and wake-up continuation flags for one parent Turn.
		* @param chat - Current parent Chat snapshot.
		* @param currentTurn - Turn number being evaluated.
		* @param catalogChildIds - Confirmed direct child session IDs when catalog projection is ready.
		* @param statuses - Live session running / pending-interaction statuses.
		* @param parentRunning - Whether the parent session is currently executing.
		* @returns Continuity flags controlling intermediate Turn chrome visibility.
		*/
		function evaluateTurnContinuity(chat, currentTurn, catalogChildIds, statuses, parentRunning) {
			const nodes = chat.nodes.values();
			const spawnedIds = /* @__PURE__ */ new Set();
			for (const node of nodes) {
				if (node.kind !== "subagent-delegation" || !("data" in node)) continue;
				const data = node.data;
				if (data.kind === "spawn") spawnedIds.add(data.childId);
			}
			let knownChildIds;
			if (catalogChildIds !== void 0) {
				knownChildIds = new Set(catalogChildIds);
				for (const id of spawnedIds) knownChildIds.add(id);
			} else if (spawnedIds.size > 0) knownChildIds = spawnedIds;
			const factsByTurn = /* @__PURE__ */ new Map();
			const ensureTurn = (turn) => {
				let facts = factsByTurn.get(turn);
				if (facts === void 0) {
					facts = {
						turn,
						hasHumanStart: false,
						isSubagentWakeup: false,
						endedAbnormally: false,
						childIds: /* @__PURE__ */ new Set()
					};
					factsByTurn.set(turn, facts);
				}
				return facts;
			};
			for (const node of nodes) {
				const info = nodeTurnInfo(node);
				if (info === void 0) continue;
				const facts = ensureTurn(info.turn);
				if (isAbnormalEndReason(info.endReasonKind)) facts.endedAbnormally = true;
				if (node.kind === "user" || node.kind === "steering" && info.step === 1) facts.hasHumanStart = true;
				else if (node.kind === "turn-trigger" && "data" in node) {
					const data = node.data;
					if (isSubagentWakeupSource(data.source, knownChildIds)) facts.isSubagentWakeup = true;
				} else if (node.kind === "subagent-delegation" && "data" in node) {
					const data = node.data;
					if (data.kind === "spawn" || knownChildIds === void 0 || knownChildIds.has(data.childId)) facts.childIds.add(data.childId);
				}
			}
			const turnOrder = chat.timeline?.turnOrder !== void 0 && chat.timeline.turnOrder.length > 0 ? chat.timeline.turnOrder : [...factsByTurn.keys()].sort((left, right) => left - right);
			const currentIdx = turnOrder.indexOf(currentTurn);
			if (currentIdx === -1) return {
				suppressTail: false,
				continuedBySubagent: false,
				hideNextTurnProcess: false
			};
			let groupStart = currentIdx;
			while (groupStart > 0) {
				const facts = factsByTurn.get(turnOrder[groupStart]);
				if (facts === void 0 || facts.hasHumanStart || !facts.isSubagentWakeup) break;
				groupStart -= 1;
			}
			let groupEnd = currentIdx;
			while (groupEnd + 1 < turnOrder.length) {
				const nextFacts = factsByTurn.get(turnOrder[groupEnd + 1]);
				if (nextFacts === void 0 || nextFacts.hasHumanStart || !nextFacts.isSubagentWakeup) break;
				groupEnd += 1;
			}
			const groupChildIds = /* @__PURE__ */ new Set();
			for (let i = groupStart; i <= groupEnd; i += 1) {
				const facts = factsByTurn.get(turnOrder[i]);
				if (facts === void 0) continue;
				for (const childId of facts.childIds) groupChildIds.add(childId);
			}
			const nextFacts = currentIdx < groupEnd ? factsByTurn.get(turnOrder[currentIdx + 1]) : void 0;
			const continuedBySubagent = nextFacts !== void 0;
			const hideNextTurnProcess = continuedBySubagent && !nextFacts.endedAbnormally;
			let hasActiveGroupSubagent = false;
			for (const childId of groupChildIds) {
				const status = statuses.get(childId);
				if (status?.running === true || status?.pendingInteraction !== void 0) {
					hasActiveGroupSubagent = true;
					break;
				}
			}
			const parentContinuingTask = currentIdx === turnOrder.length - 1 && groupChildIds.size > 0 && parentRunning;
			return {
				suppressTail: continuedBySubagent || hasActiveGroupSubagent || parentContinuingTask,
				continuedBySubagent,
				hideNextTurnProcess
			};
		}
		// src/client/SubagentToolTimeline.tsx
		/** Accumulated collapsible subagent tool-call timeline rendered inside the delegating parent turn. */
		const SUBAGENT_CHAT_ADDRESS = "dsh-resource://subagentchat/session/";
		/** Canonical Sidebar chat resource address shared with `@deepseek-ai/dsh-client-ui-subagent`. */
		function subagentChatAddress(address) {
			const query = new URLSearchParams({
				parent: address.parentSessionId,
				mode: address.mode
			});
			return `${SUBAGENT_CHAT_ADDRESS}${encodeURIComponent(address.childSessionId)}?${query}`;
		}
		const CATEGORY_KEY = {
			webSearch: "timeline.cat.webSearch",
			webFetch: "timeline.cat.webFetch",
			command: "timeline.cat.command",
			read: "timeline.cat.read",
			readImage: "timeline.cat.readImage",
			glob: "timeline.cat.glob",
			write: "timeline.cat.write",
			code: "timeline.cat.code",
			other: "timeline.cat.other"
		};
		const CALL_STATUS_KEY = {
			preparing: "timeline.call.preparing",
			running: "timeline.call.running",
			ok: "timeline.call.ok",
			error: "timeline.call.error",
			interrupted: "timeline.call.interrupted"
		};
		function callDotState(status) {
			if (status === "preparing" || status === "running") return "ongoing";
			if (status === "error" || status === "interrupted") return "error";
			return "done";
		}
		function formatCategorySummary(counts, t) {
			return counts.map((entry) => t(CATEGORY_KEY[entry.category], { count: entry.count })).join(t("timeline.cat.sep"));
		}
		function renderCallRow(call, scopeKey, expandedCalls, expandedOutputs, toggleCall, toggleOutput, t) {
			const callKey = `${scopeKey}:call:${call.callId}`;
			const isOpen = expandedCalls[callKey] === true;
			const statusLabel = t(CALL_STATUS_KEY[call.status]);
			const failed = call.status === "error" || call.status === "interrupted";
			const active = call.status === "running" || call.status === "preparing";
			const preview = active ? statusLabel : call.shortResult !== "" ? failed ? `${statusLabel} · ${call.shortResult}` : call.shortResult : statusLabel;
			const endClock = call.endedAt === void 0 ? "" : formatClock(call.endedAt);
			const resultHeading = active || endClock === "" ? t("timeline.call.resultLabel") : t("timeline.call.resultWithMeta", {
				status: statusLabel,
				time: endClock
			});
			const outputExpanded = expandedOutputs[callKey] === true;
			const visibleOutput = outputExpanded ? call.outputText : call.outputPreview;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "tst-call-item",
				"data-subagent-call": call.callId,
				"data-call-status": call.status,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: "tst-call-row",
					"aria-expanded": isOpen,
					onClick: () => {
						toggleCall(callKey, !isOpen);
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "tst-call-dot",
							"aria-hidden": "true",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: callDotState(call.status) })
						}),
						call.toolName !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
							className: "tst-call-name",
							children: call.toolName
						}),
						call.target !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "tst-call-target",
							children: call.target
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: failed ? "tst-call-preview tst-call-preview-error" : "tst-call-preview",
							children: preview
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: isOpen ? "tst-chevron tst-chevron-open" : "tst-chevron",
							"aria-hidden": "true",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronRightOutlineRegular, { size: 12 })
						})
					]
				}), isOpen && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "tst-io-panel",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "tst-io-label",
							children: t("timeline.call.argsLabel")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
							className: "tst-io-code",
							children: call.argsMissing ? t("timeline.call.argsMissing") : call.inputText !== "" ? call.inputText : t("timeline.call.argsEmpty")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "tst-io-label",
							children: resultHeading
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
							className: "tst-io-code",
							children: active ? t("timeline.call.waitingResult") : visibleOutput !== "" ? visibleOutput : t("timeline.call.emptyResult")
						}),
						!active && call.outputTruncated && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "tst-text-button",
							onClick: () => {
								toggleOutput(callKey, !outputExpanded);
							},
							children: t(outputExpanded ? "timeline.call.collapseOutput" : "timeline.call.expandOutput")
						})
					]
				})]
			}, call.callId);
		}
		function SubagentChildTimelineBody({ parentSessionId, address, label, anchorSeq, interactionKind, isMultiTurn, isLatest, sliceStartTime, sliceEndTime, useSession, useChat, useProjection, useSessionStatus, useStore, actions, openChild, openChildAside, loadOlderChild, reloadChild, t }) {
			const childId = address.childSessionId;
			const session = useSession((snapshot) => snapshot);
			const chat = useChat((snapshot) => snapshot);
			const toolCounts = useProjection("subagentToolCounts");
			const timing = useProjection("subagentTiming");
			const statusSnapshot = useSessionStatus((snapshot) => snapshot.get(childId));
			const expandedSections = useStore((state) => state.expandedSections);
			const expandedBatches = useStore((state) => state.expandedBatches);
			const expandedCalls = useStore((state) => state.expandedCalls);
			const expandedOutputs = useStore((state) => state.expandedOutputs);
			const sliceWindow = (0, react.useMemo)(() => isMultiTurn ? {
				startTime: sliceStartTime,
				endTime: sliceEndTime
			} : void 0, [
				isMultiTurn,
				sliceStartTime,
				sliceEndTime
			]);
			const model = (0, react.useMemo)(() => buildSubagentTimelineModel(chat, toolCounts?.ownStartSeq, sliceWindow), [
				chat,
				toolCounts?.ownStartSeq,
				sliceWindow
			]);
			const pendingInteraction = isLatest ? statusSnapshot?.pendingInteraction : void 0;
			const running = isLatest && (statusSnapshot?.running ?? session.running);
			const loadFailed = session.openState === "error";
			const totalCount = toolCounts === void 0 ? model.loadedCommitted : Math.max(toolCounts.total, model.loadedCommitted);
			const countLabel = isMultiTurn ? t("timeline.count.slice", { count: model.loadedCommitted }) : toolCounts === void 0 ? t("timeline.count.loaded", { count: totalCount }) : t("timeline.count.total", { count: totalCount });
			const countBreakdown = t("timeline.count.breakdown", {
				succeeded: model.succeeded,
				running: model.running,
				failed: model.failed
			});
			const statusState = !isLatest ? loadFailed ? "error" : "done" : pendingInteraction !== void 0 ? "warning" : running ? "ongoing" : loadFailed ? "error" : timing?.lastTurnCompleted === true ? "done" : "idle";
			const statusText = !isLatest ? loadFailed ? t("timeline.status.error") : t("timeline.status.returned") : pendingInteraction !== void 0 ? t("timeline.status.pending") : running ? t("timeline.status.running") : loadFailed ? t("timeline.status.error") : timing?.lastTurnCompleted === true ? t("timeline.status.completed") : t("timeline.status.ended");
			const scopeKey = `${parentSessionId}:${childId}:${String(anchorSeq)}`;
			const newestBatchKey = model.batches.at(-1)?.key;
			const hasFeedContent = loadFailed || isLatest && session.hasMore || model.batches.length > 0 || running;
			const defaultSectionOpen = running || pendingInteraction !== void 0 || loadFailed;
			const sectionOpen = hasFeedContent && (expandedSections[scopeKey] ?? defaultSectionOpen);
			const subagentActive = running || pendingInteraction !== void 0;
			const statusClass = [
				"tst-status",
				pendingInteraction !== void 0 ? "tst-status-pending" : "",
				loadFailed && !running && pendingInteraction === void 0 ? "tst-status-error" : ""
			].filter(Boolean).join(" ");
			const headerMeta = /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "tst-agent-mark",
					"aria-hidden": "true",
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconAgentPresetOutlineRegular, { size: 13 })
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "tst-agent-title",
					children: label
				}),
				interactionKind === "followup" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "tst-followup-badge",
					children: t("timeline.followupBadge")
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					className: statusClass,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: statusState }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: statusText })]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "tst-counts",
					title: countBreakdown,
					children: countLabel
				})
			] });
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "tst-section",
				"aria-label": t("timeline.region", { label }),
				"data-subagent-timeline": childId,
				"data-subagent-interaction": interactionKind,
				"data-subagent-latest": isLatest ? "true" : "false",
				"data-subagent-active": subagentActive ? "true" : "false",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "tst-header",
					children: [hasFeedContent ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "tst-header-toggle",
						"aria-expanded": sectionOpen,
						"data-subagent-section-toggle": "",
						onClick: () => {
							actions.toggleSection(scopeKey, !sectionOpen);
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: sectionOpen ? "tst-chevron tst-chevron-open" : "tst-chevron",
							"aria-hidden": "true",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronRightOutlineRegular, { size: 12 })
						}), headerMeta]
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "tst-header-info",
						children: headerMeta
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: "tst-actions",
						children: [
							pendingInteraction !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: "tst-inline-action",
								onClick: () => {
									openChildAside(address);
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("timeline.handlePending") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronRightOutlineRegular, { size: 12 })]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: "tst-inline-action",
								onClick: () => {
									openChild(address);
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("timeline.openChild") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronRightOutlineRegular, { size: 12 })]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
								label: t("timeline.openAside"),
								portal: true,
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "tst-icon-action",
									"aria-label": t("timeline.openAside.aria", { label }),
									onClick: () => {
										openChildAside(address);
									},
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconCompareSplitOutlineRegular, { size: 14 })
								})
							})
						]
					})]
				}), sectionOpen && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "tst-feed",
					children: [
						loadFailed && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "tst-error-row",
							role: "alert",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("timeline.status.error") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: "tst-text-button",
								onClick: () => {
									reloadChild(address);
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconRefreshOutlineRegular, { size: 12 }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("timeline.reload") })]
							})]
						}),
						isLatest && session.hasMore && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "tst-text-button",
							disabled: session.loadingOlder,
							onClick: () => {
								loadOlderChild(childId);
							},
							children: t(session.loadingOlder ? "timeline.loadingOlder" : "timeline.loadOlder")
						}),
						!loadFailed && running && model.batches.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "tst-notice",
							children: t("timeline.empty")
						}),
						model.batches.map((batch) => {
							const batchStoreKey = `${scopeKey}:${batch.key}`;
							const isOpen = expandedBatches[batchStoreKey] ?? batch.key === newestBatchKey;
							const clock = formatClock(batch.startedAt);
							const summaryText = formatCategorySummary(batch.categoryCounts, t);
							const headingText = batch.heading ?? (batch.calls[0]?.target || t("timeline.batch.fallbackTitle"));
							const outcomeText = batch.activeCount > 1 ? t("timeline.batch.activeMany", { count: batch.activeCount }) : batch.activeCount === 1 ? t("timeline.batch.activeOne", { detail: batch.activeDetail || t("timeline.batch.fallbackTitle") }) : batch.settledPreview;
							return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "tst-batch",
								"data-subagent-batch": batch.key,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: "tst-batch-heading",
										"aria-expanded": isOpen,
										onClick: () => {
											actions.toggleBatch(batchStoreKey, !isOpen);
										},
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "tst-batch-icon",
												"aria-hidden": "true",
												children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconSparkleRegular, { size: 13 })
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "tst-batch-title",
												children: headingText
											}),
											clock !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "tst-clock",
												children: clock
											})
										]
									}),
									summaryText !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: "tst-batch-summary",
										"aria-expanded": isOpen,
										onClick: () => {
											actions.toggleBatch(batchStoreKey, !isOpen);
										},
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: summaryText }),
											batch.failedCount > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "tst-failed-note",
												children: t("timeline.batch.failedCount", { count: batch.failedCount })
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: isOpen ? "tst-chevron tst-chevron-open" : "tst-chevron",
												"aria-hidden": "true",
												children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronRightOutlineRegular, { size: 12 })
											})
										]
									}),
									!isOpen && outcomeText !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "tst-outcome",
										children: outcomeText
									}),
									isOpen && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "tst-call-list",
										children: batch.calls.map((call) => renderCallRow(call, scopeKey, expandedCalls, expandedOutputs, actions.toggleCall, actions.toggleOutput, t))
									})
								]
							}, batch.key);
						})
					]
				})]
			});
		}
		function nodeTurnKey(node) {
			if ((node.location.kind === "step" || node.location.kind === "turn") && node.location.turn !== void 0) return `t:${String(node.location.turn.turn)}`;
			return `s:${String(node.anchorSeq)}`;
		}
		function SubagentTimelineLocalItem({ parentSessionId, address, displayLabel, anchorSeq, interactionKind, isMultiTurn, isLatest, loadingActive, sliceStartTime, sliceEndTime, useResource, SessionProvider, renderSlot, t }) {
			const resource = useResource(subagentChatAddress(address));
			if (resource.value === void 0) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
				className: "tst-section",
				"aria-label": t("timeline.region", { label: displayLabel }),
				"data-subagent-active": loadingActive ? "true" : "false",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "tst-header",
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "tst-header-info",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "tst-agent-mark",
								"aria-hidden": "true",
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconAgentPresetOutlineRegular, { size: 13 })
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "tst-agent-title",
								children: displayLabel
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								className: "tst-status",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "ongoing" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("loading.label") })]
							})
						]
					})
				})
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SessionProvider, {
				session: resource.value.reference,
				children: renderSlot("subagent.timeline.child", {
					parentSessionId,
					address,
					label: displayLabel,
					anchorSeq,
					interactionKind,
					isMultiTurn,
					isLatest,
					...sliceStartTime === void 0 ? {} : { sliceStartTime },
					...sliceEndTime === void 0 ? {} : { sliceEndTime }
				})
			});
		}
		function SubagentTimelineItem({ parentSessionId, entry, displayLabel, requiresOpening, anchorSeq, interactionKind, isMultiTurn, isLatest, loadingActive, sliceStartTime, sliceEndTime, openChild, openChildAside, useResource, SessionProvider, renderSlot, t }) {
			if (entry.mode === "external") return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "tst-section",
				"aria-label": t("timeline.region", { label: displayLabel }),
				"data-subagent-timeline": entry.id,
				"data-subagent-external": "",
				"data-subagent-latest": isLatest ? "true" : "false",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "tst-header",
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "tst-header-info",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "tst-agent-mark",
							"aria-hidden": "true",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconAgentPresetOutlineRegular, { size: 13 })
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "tst-agent-title",
							children: displayLabel
						})]
					})
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "tst-external-body",
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "tst-notice",
						children: t("timeline.external")
					})
				})]
			});
			const address = {
				parentSessionId,
				childSessionId: entry.id,
				mode: entry.mode
			};
			if (requiresOpening) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
				className: "tst-section",
				"aria-label": t("timeline.region", { label: displayLabel }),
				"data-subagent-timeline": entry.id,
				"data-subagent-migration-required": "",
				"data-subagent-latest": isLatest ? "true" : "false",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "tst-header",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "tst-header-info",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "tst-agent-mark",
								"aria-hidden": "true",
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconAgentPresetOutlineRegular, { size: 13 })
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "tst-agent-title",
								children: displayLabel
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "tst-status",
								children: t("catalog.migrationRequired")
							})
						]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "tst-actions",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							className: "tst-inline-action",
							onClick: () => {
								openChild(address);
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("timeline.openChild") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronRightOutlineRegular, {
								size: 12,
								"aria-hidden": "true"
							})]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
							label: t("timeline.openAside"),
							portal: true,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "tst-icon-action",
								"aria-label": t("timeline.openAside.aria", { label: displayLabel }),
								onClick: () => {
									openChildAside(address);
								},
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconCompareSplitOutlineRegular, {
									size: 14,
									"aria-hidden": "true"
								})
							})
						})]
					})]
				})
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SubagentTimelineLocalItem, {
				parentSessionId,
				address,
				displayLabel,
				anchorSeq,
				interactionKind,
				isMultiTurn,
				isLatest,
				loadingActive,
				sliceStartTime,
				sliceEndTime,
				useResource,
				SessionProvider,
				renderSlot,
				t
			});
		}
		function SubagentTimelinePanel({ sessionId, delegations, suppressTail, continuedBySubagent, hideNextTurnProcess, openChild, openChildAside, useChat, useSessions, useSessionStatus, useResource, SessionProvider, renderSlot, t }) {
			const parentChat = useChat((snapshot) => snapshot);
			const catalogSnapshot = useSessions((state) => state.projectionsBySession[sessionId]);
			const summaries = useSessions((state) => state.byId);
			const statuses = useSessionStatus((snapshot) => snapshot);
			const resolved = (0, react.useMemo)(() => {
				const catalogEntries = catalogSnapshot?.values.subagentCatalog;
				const catalogById = catalogEntries === void 0 ? void 0 : new Map(catalogEntries.map((entry) => [entry.id, entry]));
				const anchorsByChild = /* @__PURE__ */ new Map();
				for (const node of parentChat.nodes.values()) {
					if (node.kind !== "subagent-delegation" || !("data" in node)) continue;
					const data = node.data;
					if (data.kind === "followup" && catalogById?.get(data.childId) === void 0) continue;
					if (data.kind === "spawn" && catalogSnapshot?.state === "ready" && catalogById !== void 0 && catalogById.get(data.childId) === void 0) continue;
					const turnKey = nodeTurnKey(node);
					const list = anchorsByChild.get(data.childId) ?? [];
					const sameTurnIdx = list.findIndex((item) => item.turnKey === turnKey);
					if (sameTurnIdx === -1) list.push({
						seq: data.seq,
						time: data.time,
						kind: data.kind,
						turnKey
					});
					else {
						const prev = list[sameTurnIdx];
						if (prev.kind === "followup" && data.kind === "spawn" || prev.kind === data.kind && data.seq < prev.seq) list[sameTurnIdx] = {
							seq: data.seq,
							time: data.time,
							kind: data.kind,
							turnKey
						};
					}
					anchorsByChild.set(data.childId, list);
				}
				for (const list of anchorsByChild.values()) list.sort((left, right) => left.seq - right.seq);
				const byChild = /* @__PURE__ */ new Map();
				const order = [];
				for (const delegation of delegations) {
					const existing = byChild.get(delegation.childId);
					if (existing === void 0) {
						byChild.set(delegation.childId, delegation);
						order.push(delegation.childId);
					} else if (existing.kind === "followup" && delegation.kind === "spawn" || existing.kind === delegation.kind && delegation.seq < existing.seq) byChild.set(delegation.childId, delegation);
				}
				const items = [];
				for (const childId of order) {
					const delegation = byChild.get(childId);
					const projected = catalogById?.get(childId);
					if (delegation.kind === "followup") {
						if (projected === void 0) continue;
					} else if (catalogSnapshot?.state === "ready" && catalogById !== void 0 && projected === void 0) continue;
					const mode = delegation.mode ?? "unknown";
					const entry = projected ?? (mode === "continuable" ? {
						id: childId,
						createdAt: delegation.time,
						mode: "continuable",
						label: delegation.label ?? childId
					} : {
						id: childId,
						createdAt: delegation.time,
						mode,
						...delegation.label === void 0 ? {} : { label: delegation.label }
					});
					const summary = summaries[entry.id];
					const label = entry.label ?? summary?.projectionValues?.subagent?.label ?? summary?.displayTitle ?? entry.id;
					const anchors = anchorsByChild.get(childId) ?? [{
						seq: delegation.seq,
						time: delegation.time,
						kind: delegation.kind,
						turnKey: ""
					}];
					let idx = anchors.findIndex((item) => item.seq === delegation.seq);
					if (idx === -1) idx = anchors.length - 1;
					const isMultiTurn = anchors.length > 1;
					const isLatest = idx === anchors.length - 1;
					const sliceStartTime = idx > 0 ? anchors[idx].time : void 0;
					const sliceEndTime = idx + 1 < anchors.length ? anchors[idx + 1].time : void 0;
					items.push({
						entry,
						label,
						requiresOpening: summary?.formatStatus === "migration-required",
						anchorSeq: anchors[idx].seq,
						interactionKind: delegation.kind,
						isMultiTurn,
						isLatest,
						...sliceStartTime === void 0 ? {} : { sliceStartTime },
						...sliceEndTime === void 0 ? {} : { sliceEndTime }
					});
				}
				return items;
			}, [
				catalogSnapshot,
				delegations,
				parentChat,
				summaries
			]);
			if (resolved.length === 0) {
				if (suppressTail !== true && continuedBySubagent !== true && hideNextTurnProcess !== true) return null;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					hidden: true,
					"data-subagent-suppress-tail": suppressTail === true ? "true" : void 0,
					"data-subagent-continued": continuedBySubagent === true ? "true" : void 0,
					"data-subagent-hide-next-process": hideNextTurnProcess === true ? "true" : void 0
				});
			}
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "tst-stack",
				"data-subagent-timelines": "",
				"data-subagent-suppress-tail": suppressTail === true ? "true" : void 0,
				"data-subagent-continued": continuedBySubagent === true ? "true" : void 0,
				"data-subagent-hide-next-process": hideNextTurnProcess === true ? "true" : void 0,
				children: resolved.map(({ entry, label, requiresOpening, anchorSeq, interactionKind, isMultiTurn, isLatest, sliceStartTime, sliceEndTime }) => {
					const st = statuses.get(entry.id);
					const loadingActive = isLatest && (st?.running === true || st?.pendingInteraction !== void 0);
					return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SubagentTimelineItem, {
						parentSessionId: sessionId,
						entry,
						displayLabel: label,
						requiresOpening,
						anchorSeq,
						interactionKind,
						isMultiTurn,
						isLatest,
						loadingActive,
						sliceStartTime,
						sliceEndTime,
						openChild,
						openChildAside,
						useResource,
						SessionProvider,
						renderSlot,
						t
					}, `${entry.id}:${String(anchorSeq)}`);
				})
			});
		}
		function SubagentDelegationNodeView({ node, useChat, renderFactorySlot }) {
			const turn = locationTurnNumber(node.location);
			const delegatedToWaitAnchor = useChat((snapshot) => turn !== void 0 ? turnHasWaitAnchor(snapshot, turn) : false);
			const delegations = (0, react.useMemo)(() => [node.data], [node.data]);
			if (delegatedToWaitAnchor) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: renderFactorySlot("subagent.timeline", { delegations }) });
		}
		function SubagentWaitAnchorNodeView({ node, useChat, renderFactorySlot }) {
			const turn = node.data.turn ?? locationTurnNumber(node.location);
			const parentChat = useChat((snapshot) => snapshot);
			const delegations = (0, react.useMemo)(() => turn === void 0 ? [] : collectTurnDelegations(parentChat, turn), [parentChat, turn]);
			if (delegations.length === 0) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: renderFactorySlot("subagent.timeline", { delegations }) });
		}
		function SubagentTurnTailActive({ sessionId, turn, delegations, useChat, useSession, useSessions, useSessionStatus, renderFactorySlot }) {
			const parentChat = useChat((snapshot) => snapshot);
			const parentRunning = useSession((snapshot) => snapshot.running);
			const catalogSnapshot = useSessions((state) => state.projectionsBySession[sessionId]);
			const statuses = useSessionStatus((snapshot) => snapshot);
			const continuity = (0, react.useMemo)(() => {
				const catalogChildIds = catalogSnapshot?.state === "ready" && catalogSnapshot.values.subagentCatalog !== void 0 ? new Set(catalogSnapshot.values.subagentCatalog.map((entry) => entry.id)) : void 0;
				return evaluateTurnContinuity(parentChat, turn.turn, catalogChildIds, statuses, parentRunning);
			}, [
				catalogSnapshot,
				parentChat,
				parentRunning,
				statuses,
				turn.turn
			]);
			const renderedByWaitAnchor = (0, react.useMemo)(() => turnHasWaitAnchor(parentChat, turn.turn), [parentChat, turn.turn]);
			if (delegations.length > 0 && !renderedByWaitAnchor) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: renderFactorySlot("subagent.timeline", {
				delegations,
				suppressTail: continuity.suppressTail,
				continuedBySubagent: continuity.continuedBySubagent,
				hideNextTurnProcess: continuity.hideNextTurnProcess
			}) });
			if (!continuity.suppressTail && !continuity.continuedBySubagent && !continuity.hideNextTurnProcess) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				hidden: true,
				"data-subagent-suppress-tail": continuity.suppressTail ? "true" : void 0,
				"data-subagent-continued": continuity.continuedBySubagent ? "true" : void 0,
				"data-subagent-hide-next-process": continuity.hideNextTurnProcess ? "true" : void 0
			});
		}
		function SubagentTurnTailView({ sessionId, turn, useDelegations, useChat, useSession, useSessions, useSessionStatus, renderFactorySlot }) {
			const delegations = useDelegations(String(turn.turn));
			const hasSubagentCatalog = useSessions((state) => (state.projectionsBySession[sessionId]?.values.subagentCatalog?.length ?? 0) > 0);
			if (!(delegations !== void 0 && delegations.length > 0) && !hasSubagentCatalog) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SubagentTurnTailActive, {
				sessionId,
				turn,
				delegations: delegations ?? [],
				useChat,
				useSession,
				useSessions,
				useSessionStatus,
				renderFactorySlot
			});
		}
		// \0timeline-css:/Users/huliang/.gemini/antigravity/brain/5bcdc48d-7423-457f-baa0-5820b872243c/scratch/subrepos/transo-agent-dsh-subagent-timeline/src/client/styles.css.mjs
		var styles_css_default = ".tst-stack {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  min-width: 0;\n  margin: 8px 0;\n}\n\n.tst-section {\n  display: flex;\n  flex-direction: column;\n  min-width: 0;\n  border: 0.5px solid var(--dsw-alias-border-l3);\n  border-radius: var(--dsw-radius-lg);\n  background: var(--dsw-alias-bg-layer-1);\n}\n\n.tst-header {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 8px;\n  min-width: 0;\n  padding: 6px 8px 6px 10px;\n}\n\n.tst-header-toggle,\n.tst-header-info {\n  display: flex;\n  flex: 1 1 auto;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 7px;\n  min-width: 0;\n  padding: 2px 4px;\n  border-radius: var(--dsw-radius-sm);\n}\n\n.tst-header-toggle {\n  border: 0;\n  background: transparent;\n  color: inherit;\n  font: inherit;\n  text-align: left;\n  cursor: pointer;\n}\n\n.tst-agent-mark {\n  display: inline-flex;\n  flex: none;\n  align-items: center;\n  justify-content: center;\n  width: 22px;\n  height: 22px;\n  border: 0.5px solid var(--dsw-alias-border-l2);\n  border-radius: var(--dsw-radius-sm);\n  background: var(--dsw-alias-bg-base);\n  color: var(--dsw-alias-state-business-primary);\n}\n\n.tst-agent-title {\n  min-width: 0;\n  overflow: hidden;\n  color: var(--dsw-alias-label-primary);\n  font-size: var(--dsh-content-font-size-secondary, 13px);\n  font-weight: 500;\n  line-height: 20px;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.tst-status {\n  display: inline-flex;\n  flex: none;\n  align-items: center;\n  gap: 5px;\n  color: var(--dsw-alias-label-tertiary);\n  font-size: 12px;\n  line-height: 18px;\n  white-space: nowrap;\n}\n\n.tst-status-pending {\n  color: var(--dsw-alias-state-business-primary);\n}\n\n.tst-status-error {\n  color: var(--dsw-alias-state-error-primary);\n}\n\n.tst-counts {\n  color: var(--dsw-alias-label-tertiary);\n  font-size: 12px;\n  font-variant-numeric: tabular-nums;\n  line-height: 18px;\n  white-space: nowrap;\n}\n\n.tst-actions {\n  display: inline-flex;\n  flex: none;\n  align-items: center;\n  gap: 2px;\n  margin-left: auto;\n}\n\n.tst-inline-action {\n  display: inline-flex;\n  align-items: center;\n  gap: 3px;\n  padding: 3px 6px;\n  border: 0;\n  border-radius: var(--dsw-radius-sm);\n  background: transparent;\n  color: var(--dsw-alias-state-business-primary);\n  font-size: 12px;\n  font-weight: 500;\n  line-height: 18px;\n  cursor: pointer;\n}\n\n.tst-header-toggle:focus-visible,\n.tst-inline-action:focus-visible,\n.tst-icon-action:focus-visible,\n.tst-batch-heading:focus-visible,\n.tst-batch-summary:focus-visible,\n.tst-call-row:focus-visible,\n.tst-text-button:focus-visible {\n  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));\n  outline-offset: 2px;\n}\n\n@media (hover: hover) {\n  .tst-header-toggle:hover,\n  .tst-inline-action:hover,\n  .tst-icon-action:hover,\n  .tst-batch-heading:hover,\n  .tst-batch-summary:hover,\n  .tst-call-row:hover,\n  .tst-text-button:hover {\n    background: var(--dsw-alias-interactive-bg-hover);\n  }\n\n  .tst-batch-heading:hover {\n    color: var(--dsw-alias-label-primary);\n  }\n\n  .tst-batch-summary:hover {\n    color: var(--dsw-alias-label-secondary);\n  }\n}\n\n.tst-icon-action {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 24px;\n  height: 24px;\n  padding: 0;\n  border: 0;\n  border-radius: var(--dsw-radius-sm);\n  background: transparent;\n  color: var(--dsw-alias-label-secondary);\n  cursor: pointer;\n}\n\n.tst-feed {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  min-width: 0;\n  padding: 8px 12px 10px 18px;\n  border-top: 0.5px solid var(--dsw-alias-border-l2);\n}\n\n.tst-external-body {\n  min-width: 0;\n  padding: 6px 12px 8px 18px;\n  border-top: 0.5px solid var(--dsw-alias-border-l2);\n}\n\n.tst-notice {\n  margin: 0;\n  color: var(--dsw-alias-label-tertiary);\n  font-size: 12px;\n  line-height: 18px;\n}\n\n.tst-error-row {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 8px;\n  color: var(--dsw-alias-state-error-primary);\n  font-size: 12px;\n  line-height: 18px;\n}\n\n.tst-text-button {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  align-self: flex-start;\n  padding: 2px 6px;\n  border: 0;\n  border-radius: var(--dsw-radius-sm);\n  background: transparent;\n  color: var(--dsw-alias-state-business-primary);\n  font-size: 12px;\n  line-height: 18px;\n  cursor: pointer;\n}\n\n.tst-text-button:disabled {\n  opacity: 0.5;\n  cursor: default;\n}\n\n.tst-batch {\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n  min-width: 0;\n  padding: 2px 0;\n}\n\n.tst-batch-heading {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  width: fit-content;\n  max-width: 100%;\n  padding: 2px 4px 2px 0;\n  border: 0;\n  border-radius: var(--dsw-radius-sm);\n  background: transparent;\n  color: var(--dsw-alias-label-secondary);\n  font-size: var(--dsh-content-font-size-secondary, 13px);\n  font-weight: 400;\n  line-height: 19px;\n  text-align: left;\n  cursor: pointer;\n}\n\n.tst-batch-icon {\n  display: inline-flex;\n  flex: none;\n  color: var(--dsw-alias-label-tertiary);\n}\n\n.tst-batch-title {\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.tst-clock {\n  flex: none;\n  color: var(--dsw-alias-label-tertiary);\n  font-size: 11px;\n  font-variant-numeric: tabular-nums;\n  font-weight: 400;\n  white-space: nowrap;\n}\n\n.tst-batch-summary {\n  display: inline-flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 5px;\n  width: fit-content;\n  max-width: 100%;\n  padding: 1px 4px 1px 19px;\n  border: 0;\n  border-radius: var(--dsw-radius-sm);\n  background: transparent;\n  color: var(--dsw-alias-label-tertiary);\n  font-size: 12px;\n  line-height: 18px;\n  text-align: left;\n  cursor: pointer;\n}\n\n.tst-failed-note {\n  color: var(--dsw-alias-state-error-primary);\n  font-size: 12px;\n  white-space: nowrap;\n}\n\n.tst-chevron {\n  display: inline-flex;\n  flex: none;\n  color: var(--dsw-alias-label-tertiary);\n  transition: transform 120ms ease;\n}\n\n.tst-chevron-open {\n  transform: rotate(90deg);\n}\n\n.tst-outcome {\n  margin: 0 0 0 19px;\n  color: var(--dsw-alias-label-tertiary);\n  font-size: 12px;\n  line-height: 18px;\n  overflow-wrap: anywhere;\n}\n\n.tst-call-list {\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n  min-width: 0;\n  margin: 4px 0 2px 6px;\n  padding-left: 12px;\n  border-left: 1px solid var(--dsw-alias-border-l2);\n}\n\n.tst-call-item {\n  display: flex;\n  flex-direction: column;\n  min-width: 0;\n}\n\n.tst-call-row {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n  width: 100%;\n  padding: 3px 6px;\n  border: 0;\n  border-radius: var(--dsw-radius-sm);\n  background: transparent;\n  color: var(--dsw-alias-label-primary);\n  font-size: 12px;\n  line-height: 18px;\n  text-align: left;\n  cursor: pointer;\n}\n\n.tst-call-dot {\n  display: inline-flex;\n  flex: none;\n  align-items: center;\n  justify-content: center;\n  width: 14px;\n  height: 14px;\n}\n\n.tst-call-name {\n  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;\n  font-size: 12px;\n  color: var(--dsw-alias-label-secondary);\n}\n\n.tst-call-target {\n  min-width: 0;\n  color: var(--dsw-alias-label-primary);\n  overflow-wrap: anywhere;\n}\n\n.tst-call-preview {\n  min-width: 0;\n  color: var(--dsw-alias-label-tertiary);\n  overflow-wrap: anywhere;\n}\n\n.tst-call-preview-error {\n  color: var(--dsw-alias-state-error-primary);\n}\n\n.tst-io-panel {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  min-width: 0;\n  margin: 4px 0 6px 20px;\n  padding: 8px 10px;\n  border: 0.5px solid var(--dsw-alias-border-l2);\n  border-radius: var(--dsw-radius-md);\n  background: var(--dsw-alias-bg-base);\n  font-size: 12px;\n}\n\n.tst-io-label {\n  color: var(--dsw-alias-label-tertiary);\n  font-size: 11px;\n  line-height: 16px;\n}\n\n.tst-io-code {\n  margin: 0;\n  max-height: 220px;\n  overflow: auto;\n  color: var(--dsw-alias-label-primary);\n  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;\n  font-size: 12px;\n  line-height: 18px;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n\n.tst-readonly-tag {\n  display: inline-flex;\n  flex: none;\n  align-items: center;\n  gap: 4px;\n}\n\n.tst-sidebar-panel {\n  display: flex;\n  flex-direction: column;\n  width: 100%;\n  height: 100%;\n  min-width: 0;\n  min-height: 0;\n}\n\n.tst-sidebar-header {\n  display: flex;\n  flex: none;\n  align-items: center;\n  gap: 8px;\n  min-width: 0;\n  padding: 8px 12px;\n  border-bottom: 0.5px solid var(--dsw-alias-border-l3);\n}\n\n.tst-sidebar-icon {\n  display: inline-flex;\n  flex: none;\n  color: var(--dsw-alias-state-business-primary);\n}\n\n.tst-sidebar-title {\n  min-width: 0;\n  flex: 1 1 auto;\n  overflow: hidden;\n  color: var(--dsw-alias-label-primary);\n  font-size: 13px;\n  font-weight: 500;\n  line-height: 18px;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.tst-sidebar-content {\n  display: flex;\n  flex: 1 1 auto;\n  min-width: 0;\n  min-height: 0;\n}\n\n/* Collapse empty delegation/wait-anchor wrappers when rendering is delegated or skipped. */\n[data-chat-flow-kind='subagent-delegation']:empty,\n[data-chat-flow-kind='subagent-wait-anchor']:empty {\n  display: none;\n}\n\n/* Hide intermediate turn footer bar (copy/feedback/fork/share/usage/time)\n   while any subagent in the current user task is active or once the task\n   continues into an automated subagent wake-up turn. */\n[data-turn-tail]:has([data-subagent-active='true'], [data-subagent-suppress-tail='true']) > [data-clock='end'] {\n  display: none;\n}\n\n/* Collapse an intermediate turn-tail row completely when it carries no timeline cards. */\n[data-chat-flow-kind='turn-tail']:has([data-subagent-suppress-tail='true']):not(:has([data-subagent-timelines])) {\n  display: none;\n}\n\n/* Hide automated subagent wake-up trigger rows (e.g. \"收到任务消息\" / \"子任务状态更新\")\n   immediately following a continued delegation turn. */\n[data-chat-flow-kind='turn-tail']:has([data-subagent-continued='true']) + [data-chat-flow-kind='turn-trigger'],\n[data-chat-flow-kind='turn-tail']:has([data-subagent-continued='true']) + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'],\n[data-chat-flow-kind='turn-tail']:has([data-subagent-continued='true']) + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'],\n[data-chat-flow-kind='turn-tail']:has([data-subagent-continued='true']) + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'] {\n  display: none;\n}\n\n/* Hide the continuation turn's settled process header (\"已完成，用时 X 秒\") so the\n   answer flows directly below the subagent timeline without a mid-task break. */\n[data-chat-flow-kind='turn-tail']:has([data-subagent-hide-next-process='true']) + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-process'],\n[data-chat-flow-kind='turn-tail']:has([data-subagent-hide-next-process='true']) + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-process'],\n[data-chat-flow-kind='turn-tail']:has([data-subagent-hide-next-process='true']) + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-process'],\n[data-chat-flow-kind='turn-tail']:has([data-subagent-hide-next-process='true']) + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='context'] + [data-chat-flow-kind='turn-process'],\n[data-chat-flow-kind='turn-tail']:has([data-subagent-hide-next-process='true']) + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='turn-trigger'] + [data-chat-flow-kind='context'] + [data-chat-flow-kind='turn-process'] {\n  display: none;\n}\n\n.tst-followup-badge {\n  display: inline-flex;\n  flex: none;\n  align-items: center;\n  padding: 0 6px;\n  border: 0.5px solid var(--dsw-alias-border-l2);\n  border-radius: var(--dsw-radius-sm);\n  background: var(--dsw-alias-bg-base);\n  color: var(--dsw-alias-label-secondary);\n  font-size: 11px;\n  font-weight: 400;\n  line-height: 18px;\n  white-space: nowrap;\n}\n\n@media (max-width: 650px) {\n  .tst-header {\n    gap: 6px;\n    padding: 6px;\n  }\n\n  .tst-feed,\n  .tst-external-body {\n    padding: 6px 8px 8px 12px;\n  }\n\n  .tst-actions {\n    gap: 0;\n  }\n\n  .tst-batch-summary,\n  .tst-outcome {\n    padding-left: 14px;\n    margin-left: 0;\n  }\n}\n";
		// src/client/timeline-store.ts
		/** Shared disclosure state for subagent tool timelines across node and turn-tail transitions. */
		function createSubagentTimelineStore() {
			return (0, _deepseek_ai_dsh_client_store.defineStore)({
				init: () => ({
					expandedSections: {},
					expandedBatches: {},
					expandedCalls: {},
					expandedOutputs: {}
				}),
				actions: {
					toggleSection: (draft, key, open) => {
						draft.expandedSections[key] = open;
					},
					toggleBatch: (draft, key, open) => {
						draft.expandedBatches[key] = open;
					},
					toggleCall: (draft, key, open) => {
						draft.expandedCalls[key] = open;
					},
					toggleOutput: (draft, key, open) => {
						draft.expandedOutputs[key] = open;
					}
				}
			});
		}
		// src/client/index.ts
		const PACKAGE_ID = "@transo/transo-subagent-timeline";
		const STYLE_TAG_ID = "transo-subagent-timeline-styles";
		const name = "transo-subagent-timeline-client";
		const inject = [
			"sessions",
			"uiWorkspace",
			"slots",
			"locale",
			"sidebarRight"
		];
		function injectPluginStyles() {
			if (typeof document === "undefined") return () => void 0;
			const existing = document.getElementById(STYLE_TAG_ID);
			if (existing) existing.remove();
			const style = document.createElement("style");
			style.id = STYLE_TAG_ID;
			style.dataset.plugin = PACKAGE_ID;
			style.textContent = styles_css_default;
			document.head.appendChild(style);
			return () => {
				style.remove();
			};
		}
		function selectReadOnlySubagent(owner) {
			if (owner.pendingInteraction !== void 0) return null;
			const subagent = owner.session?.subagent;
			if (subagent === void 0 || subagent === null) return null;
			return { reason: "read-only" };
		}
		/**
		* Mount the inline subagent tool timeline and read-only child views in DSH Web / Desktop.
		* @param ctx - Browser Cordis context.
		*/
		function apply(ctx) {
			ctx.effect(() => injectPluginStyles(), "transo-subagent-timeline: styles");
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en,
				ja,
				es,
				fr,
				de,
				ru,
				pt
			}), "transo-subagent-timeline: dictionaries");
			const openChild = (address) => {
				ctx.uiWorkspace.openSession(address);
			};
			const openChildAside = (address) => {
				ctx.sidebarRight.openResource(subagentChatAddress(address), {
					kind: "subagentchat",
					preferNewPane: true
				});
			};
			const timelineStore = createSubagentTimelineStore();
			const timelineActions = () => ({
				openChild,
				openChildAside,
				loadOlderChild(childSessionId) {
					ctx.sessions.binding(childSessionId)?.session.loadOlder();
				},
				reloadChild(address) {
					ctx.sessions.using(address, { source: "sidebarChat" }, () => {}).catch(() => {});
				}
			});
			ctx.slots.inject("conversation.session.header.actions", () => ctx.slots.register({
				name: "conversation.session.header.actions",
				id: "transo-subagent-readonly-badge",
				order: 10,
				locale: NS
			}, SubagentReadOnlyBadge));
			ctx.slots.inject("sidebar.chat.conversation", () => ctx.slots.register({
				name: "sidebar.chat.conversation",
				priority: -1,
				locale: NS
			}, SubagentSidebarPanel));
			ctx.slots.inject("conversation.composer", () => ctx.slots.register({
				name: "conversation.composer",
				priority: -20,
				locale: NS,
				select: selectReadOnlySubagent
			}, SubagentReadOnlyComposer));
			ctx.inject(["uiConversation"], (scope) => {
				if (scope.uiConversation.subagentReadOnly !== void 0) scope.effect(() => scope.uiConversation.subagentReadOnly.enforce(), "transo-subagent-timeline: enforce read-only subagents");
				scope.effect(() => scope.uiConversation.events.register(subagentDelegationDefinition), "transo-subagent-timeline: delegation conversation definition");
				scope.effect(() => scope.uiConversation.events.register(subagentWaitAnchorDefinition), "transo-subagent-timeline: wait-anchor conversation definition");
				scope.effect(() => scope.slots.registerFactory({
					name: "subagent.timeline",
					scope: "session",
					locale: NS,
					inject: timelineActions,
					children: { "subagent.timeline.child": {
						kind: "single",
						scope: "session"
					} }
				}, SubagentTimelinePanel), "transo-subagent-timeline: timeline factory");
				scope.slots.inject("subagent.timeline.child", () => scope.slots.register({
					name: "subagent.timeline.child",
					locale: NS,
					store: timelineStore,
					inject: timelineActions
				}, SubagentChildTimelineBody));
				scope.slots.inject("conversation.chat.node", () => scope.slots.register({
					name: "conversation.chat.node",
					key: "subagent-delegation"
				}, SubagentDelegationNodeView));
				scope.slots.inject("conversation.chat.node", () => scope.slots.register({
					name: "conversation.chat.node",
					key: "subagent-wait-anchor"
				}, SubagentWaitAnchorNodeView));
				scope.slots.inject("conversation.chat.turnTail", () => scope.slots.register({
					name: "conversation.chat.turnTail",
					id: "subagent-delegation",
					inject: (sessionId) => {
						const binding = scope.sessions.binding(sessionId);
						if (binding === void 0) throw new Error(`transo-subagent-timeline: unknown session "${sessionId}"`);
						const chat = scope.uiConversation.binding(binding).target("chat");
						return { keyedHooks: { delegations: (turn) => {
							const snapshot = chat.getSnapshot();
							if (snapshot === void 0) throw new Error("transo-subagent-timeline: Chat target is unavailable");
							return snapshot.nodes.turnDataSource(Number(turn), "subagent-delegation");
						} } };
					}
				}, SubagentTurnTailView));
			});
		}
		exports.apply = apply;
		exports.inject = inject;
		exports.name = name;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map