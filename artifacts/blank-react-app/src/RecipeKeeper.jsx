import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Camera, Plus, X, ChevronLeft, Check, ShoppingCart,
  Loader2, Trash2, Search, FolderPlus, PencilLine, GripVertical,
  List, LayoutGrid, Settings2, ChefHat, Play, Pause, RotateCcw, ChevronRight,
  Lightbulb, ArrowBigUp, Flame, Sparkles, LogOut, Home, User, Share2, Link2, ArrowLeftRight,
  Mail, FileText, ShieldCheck, Send, Info, Bell, Undo2, Lock,
} from "lucide-react";
import {
  onAuthStateChanged,
  signOut,
  linkWithCredential,
  linkWithPopup,
  GoogleAuthProvider,
} from "firebase/auth";
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs, terminate, clearIndexedDbPersistence } from "firebase/firestore";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { AppLauncher } from "@capacitor/app-launcher";
import { LocalNotifications } from "@capacitor/local-notifications";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { auth, db } from "./firebase";
import LoginScreen from "./LoginScreen";

// 안드로이드 앱의 공유 받기 (android/.../ShareReceiverPlugin.java, 앱 1.3부터)
const ShareReceiver = registerPlugin("ShareReceiver");

// 공유로 넘어온 글자에서 링크를 찾아요. 링크가 없으면 link는 null이에요.
function parseSharedText(raw) {
  const text = (raw || "").trim();
  if (!text) return null;
  const match = text.match(/https?:\/\/\S+/);
  return { link: match ? match[0].replace(/[)\].,]+$/, "") : null, text };
}

const C = {
  ink: "#FFFFFF",
  card: "#F8F0E4",
  raised: "#F1E3EC",
  line: "#E6D6E0",
  ember: "#6B3F5C",
  emberSoft: "#6B3F5C20",
  turmeric: "#B9762C",
  scallion: "#5B8B5A",
  paper: "#3B2438",
  muted: "#8C7B6B",
};

const CATEGORIES = ["한식", "중식", "일식", "양식", "디저트", "기타"];

// 앱 전체를 통틀어 하루에 AI 채팅으로 물어볼 수 있는 최대 횟수 (레시피별이 아니라 유저당 1개로 통합 집계)
const CHAT_DAILY_LIMIT = 10;

// 쿠키 대화 기록 저장 — 레시피별(장바구니는 따로 1개)로 Firestore에 남겨서 창을 닫거나 앱을 다시 켜도 이어서 볼 수 있어요.
// 저장은 최근 CHAT_STORE_LIMIT개 메시지까지만, AI에게 맥락으로 보내는 건 최근 CHAT_API_HISTORY_LIMIT개까지만 (API 비용 관리)
const CHAT_STORE_LIMIT = 30;
const CHAT_API_HISTORY_LIMIT = 10;
function chatStorageKey(contextType, recipeId) {
  if (contextType === "cart") return "aiChat_cart";
  if (!recipeId) return null;
  return `aiChat_recipe_${String(recipeId).replace(/\//g, "_")}`;
}

// 쿠키 채팅 시트를 열 때마다 이 중 하나를 랜덤으로 보여주는 빈 상태 인사말 (레시피/장바구니 공통)
const COOKIE_GREETINGS = [
  "안녕하세요!\n저는 요리의 만능열쇠 쿠키(cook-key)예요\n편하게 쿠키라고 불러주세요\n어떤 도움이 필요하세요?",
  "안녕하세요, 쿠키(cook-key)예요 🔑\n막힌 요리, 제가 열어드릴게요\n재료든 조리법이든 편하게 물어보세요!",
  "안녕하세요!\n요리하다 궁금한 거 생기면 저를 찾아주세요\n쿠키(cook-key)가 도와드릴게요 :)",
];

// 쿠키 톤으로 준비해둔 감사 인사 응답 (아래 감사 패턴에 매치되면 이 중 하나를 랜덤으로 표시)
const COOKIE_THANKS_REPLIES = [
  "천만에요 😊 또 궁금한 거 있으면 편하게 불러주세요!",
  "도움이 됐다니 다행이에요! 다음에도 쿠키를 찾아주세요 🔑",
  "별말씀을요! 요리하다 막히면 언제든 물어보세요 :)",
];

// 짧은 인사말/감사 인사만 보낸 경우 AI 호출 없이 즉시 응답하기 위한 판별 — 공백 제거 후
// 10자 이하이면서 흔한 인사말·감사 패턴에 해당할 때만 매치(애매하면 null을 반환해
// 일반 AI 호출로 넘어감). 매치되면 "greeting" | "thanks"를 반환해 응답 문구 풀을 구분한다.
function isSimpleGreetingOrThanks(text) {
  const trimmed = text.replace(/\s+/g, "");
  if (!trimmed || trimmed.length > 10) return null;
  const greetingPatterns = [
    /^안녕(하세요|하십니까|히)?[!~.?]*$/,
    /^하이(요|용)?[!~.?]*$/,
    /^ㅎ+ㅇ+[!~.?]*$/,
    /^hi[!~.?]*$/i,
    /^hey[!~.?]*$/i,
    /^hello[!~.?]*$/i,
    /^헬로(우)?[!~.?]*$/,
  ];
  const thanksPatterns = [
    /^고마워(요)?[!~.?]*$/,
    /^고맙습니다[!~.?]*$/,
    /^감사(합니다|해요|드려요)?[!~.?]*$/,
    /^ㄳ+[!~.?]*$/,
    /^thanks?[!~.?]*$/i,
    /^thankyou[!~.?]*$/i,
    /^thx[!~.?]*$/i,
  ];
  if (greetingPatterns.some((re) => re.test(trimmed))) return "greeting";
  if (thanksPatterns.some((re) => re.test(trimmed))) return "thanks";
  return null;
}

// 쿠키 채팅 시트를 열 때 인사말 아래에 보여줄 예시 질문(탭 불가, 안내용 텍스트) —
// 그 시점의 실제 재료로 매번 새로 만들어요. 레시피 채팅은 양념보다 메인 재료를
// 우선 골라 대체/생략 질문 2개를, 장바구니 채팅은 담긴 재료 이름을 써서 같은 식으로
// 만들되 재료가 1개뿐이면 범용 예시를 하나 섞어요.
function getChatExampleQuestions(contextType, recipe, cartItems) {
  const substituteTemplates = [
    (name) => `예: ${name} 대신 뭐 넣어도 돼?`,
    (name) => `예: ${name} 빼도 될까? 또는 대체할 재료가 있을까?`,
  ];

  if (contextType === "cart") {
    const names = (cartItems || []).map((item) => item.name).filter(Boolean);
    if (names.length === 0) return [];
    if (names.length === 1) {
      return [substituteTemplates[0](names[0]), "예: 이 재료들로 오늘 뭐 해먹으면 좋을까?"];
    }
    return [substituteTemplates[0](names[0]), substituteTemplates[1](names[1])];
  }

  if (!recipe || !recipe.ingredients) return [];
  const mainIngredients = recipe.ingredients.filter((ing) => !ing.isSauce);
  const pool = mainIngredients.length > 0 ? mainIngredients : recipe.ingredients;
  return pool.slice(0, 2).map((ing, i) => substituteTemplates[i](ing.name));
}

// 로컬 기준 오늘 날짜를 "YYYY-MM-DD"로 반환 (UTC 변환 없이, 자정 근처 오차 방지)
function todayKey() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

// 뒤로가기 안전장치(가짜 히스토리)를 한번에 여러 개 쌓아서, 안드로이드가
// "히스토리 맨 끝"으로 오해해 앱을 통째로 꺼버리는 경계선에서 항상 멀리 떨어져 있게 해요.
function pushBackGuard(times = 3) {
  for (let i = 0; i < times; i++) {
    window.history.pushState(null, "");
  }
}
const DEFAULT_FOLDERS = ["할래", "해먹음"];

// 재료 수량 문자열을 숫자+단위로 분리 (예: "700g" -> {value:700, unit:"g"})
function parseAmountStr(s) {
  if (!s) return null;
  const m = String(s).trim().match(/^([\d.]+)\s*(.*)$/);
  if (!m) return null;
  const value = parseFloat(m[1]);
  if (isNaN(value)) return null;
  return { value, unit: m[2].trim() };
}

// 같은 재료의 수량 두 개를 하나로 합치기. 단위가 같으면 숫자를 더하고, 다르면 나란히 표기
function mergeAmount(a, b) {
  const pa = parseAmountStr(a);
  const pb = parseAmountStr(b);
  if (pa && pb && pa.unit === pb.unit) {
    const sum = pa.value + pb.value;
    const val = Number.isInteger(sum) ? sum : Math.round(sum * 10) / 10;
    return `${val}${pa.unit}`;
  }
  if (!a) return b;
  if (!b) return a;
  if (a.trim() === b.trim()) return a;
  return `${a} + ${b}`;
}

// 인분수에 맞춰 재료 수량 다시 계산 (숫자로 시작하는 수량만 계산되고, "적당량"처럼 숫자가 없으면 그대로 둠)
function scaleAmount(amountStr, scale) {
  const parsed = parseAmountStr(amountStr);
  if (!parsed || !isFinite(scale) || scale <= 0) return amountStr;
  const scaled = Math.round(parsed.value * scale * 100) / 100;
  return `${scaled}${parsed.unit}`;
}

const COOKMARK_LOGO = "data:image/png;base64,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";

const uid = () => Math.random().toString(36).slice(2, 10);

// window.storage는 Claude 대화창(artifact) 안에서만 제공되는 저장소예요.
// Netlify/Replit처럼 독립 배포된 환경에서는 이게 없기 때문에,
// 없을 경우 Firestore를 사용해서 로그인한 계정별로 데이터를 저장합니다.
// shared=false 데이터는 users/{uid}/data/{key} 문서에, shared=true 데이터는
// shared/{key} 문서에 저장됩니다 (예: 기능 제안 게시판처럼 모두가 보는 데이터).
let appStorageUid = null;
function setAppStorageUid(uid) {
  appStorageUid = uid || null;
}

const appStorage = (() => {
  if (typeof window !== "undefined" && window.storage && typeof window.storage.get === "function") {
    return window.storage;
  }
  const docRef = (key, shared) =>
    shared ? doc(db, "shared", key) : doc(db, "users", appStorageUid, "data", key);
  return {
    async get(key, shared = false) {
      try {
        if (!shared && !appStorageUid) return null;
        const snap = await getDoc(docRef(key, shared));
        if (!snap.exists()) return null;
        const data = snap.data();
        return { key, value: data.value, shared };
      } catch (e) {
        return null;
      }
    },
    async set(key, value, shared = false) {
      try {
        if (!shared && !appStorageUid) return null;
        await setDoc(docRef(key, shared), { value, updatedAt: Date.now() });
        return { key, value, shared };
      } catch (e) {
        return null;
      }
    },
    async delete(key, shared = false) {
      try {
        if (!shared && !appStorageUid) return null;
        await deleteDoc(docRef(key, shared));
        return { key, deleted: true, shared };
      } catch (e) {
        return null;
      }
    },
    async list(prefix = "", shared = false) {
      try {
        if (!shared && !appStorageUid) return { keys: [], prefix, shared };
        const colRef = shared ? collection(db, "shared") : collection(db, "users", appStorageUid, "data");
        const snaps = await getDocs(colRef);
        const keys = [];
        snaps.forEach((d) => {
          if (d.id.startsWith(prefix)) keys.push(d.id);
        });
        return { keys, prefix, shared };
      } catch (e) {
        return null;
      }
    },
  };
})();

// 조리 순서 문장에서 "5분", "30초", "1시간" 같은 시간 표현을 찾아 초 단위로 변환
function extractSeconds(text) {
  if (!text) return null;
  let total = 0;
  let found = false;
  const h = text.match(/(\d+)\s*시간/);
  if (h) { total += parseInt(h[1], 10) * 3600; found = true; }
  const m = text.match(/(\d+)\s*분/);
  if (m) { total += parseInt(m[1], 10) * 60; found = true; }
  const s = text.match(/(\d+)\s*초/);
  if (s) { total += parseInt(s[1], 10); found = true; }
  return found ? total : null;
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function playBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    setTimeout(() => { osc.stop(); ctx.close(); }, 500);
  } catch (e) {}
}

// 손잡이를 눌러 세로로 드래그해서 목록 순서를 바꾸는 재사용 훅
function useReorderList(onReorder) {
  const itemRefs = useRef([]);
  const dragIndexRef = useRef(null);
  const dragStartYRef = useRef(0);
  const [dragActiveIndex, setDragActiveIndex] = useState(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  function handleDragStart(e, idx) {
    e.preventDefault();
    dragIndexRef.current = idx;
    dragStartYRef.current = e.clientY ?? (e.touches && e.touches[0].clientY);
    setDragActiveIndex(idx);
    setDragOffsetY(0);
    document.body.style.userSelect = "none";
  }

  useEffect(() => {
    if (dragActiveIndex === null) return;
    function getY(ev) { return ev.clientY ?? (ev.touches && ev.touches[0] && ev.touches[0].clientY); }
    function onMove(ev) {
      const y = getY(ev);
      if (y == null) return;
      setDragOffsetY(y - dragStartYRef.current);
      const from = dragIndexRef.current;
      let target = from;
      itemRefs.current.forEach((el, i) => {
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (y > rect.top && y < rect.bottom) target = i;
      });
      if (target !== from) {
        onReorder(from, target);
        dragIndexRef.current = target;
        dragStartYRef.current = y;
        setDragOffsetY(0);
        setDragActiveIndex(target);
      }
    }
    function onUp() {
      dragIndexRef.current = null;
      setDragActiveIndex(null);
      setDragOffsetY(0);
      document.body.style.userSelect = "";
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onUp);
    };
  }, [dragActiveIndex, onReorder]);

  return { itemRefs, dragActiveIndex, dragOffsetY, handleDragStart };
}

function emptyDraft() {
  return {
    title: "",
    category: "기타",
    note: "",
    servings: 2,
    photos: [],
    ingredients: [{ id: uid(), name: "", amount: "", isSauce: false }],
    steps: [""],
    tips: "",
  };
}

// 메모 속 링크(https://...)를 눌러서 바로 열 수 있게 자동으로 링크 처리
function linkify(text) {
  const parts = String(text || "").split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        style={{ color: C.turmeric, textDecoration: "underline", wordBreak: "break-all" }}
      >
        {part}
      </a>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

async function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.onerror = () => reject(new Error("read fail"));
    r.readAsDataURL(file);
  });
}

// 완성 사진은 저장 공간을 아끼기 위해 적당한 크기로 줄여서 저장
async function compressImage(file, maxDim = 900, quality = 0.72) {
  const dataUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error("read fail"));
    r.readAsDataURL(file);
  });
  return compressDataUrl(dataUrl, maxDim, quality);
}

async function compressDataUrl(dataUrl, maxDim = 900, quality = 0.72) {
  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image load fail"));
    image.src = dataUrl;
  });
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", quality);
}

// ---- 사진 저장 방식 ----
// 레시피는 모두 문서 하나(users/{uid}/data/recipes)에 저장되는데, Firestore 문서는 최대 1MB라
// 사진을 레시피 안에 직접 넣으면 몇 장만 쌓여도 저장이 실패해요.
// 그래서 사진은 한 장씩 별도 문서(users/{uid}/data/photo_{id})에 저장하고,
// 레시피의 photos 배열에는 "photo:{id}" 형태의 참조만 넣어요.
// (같은 data 컬렉션이라 보안 규칙 변경이 필요 없고, 탈퇴 시 users/{uid} 전체 삭제에 같이 지워져요.)
const PHOTO_REF_PREFIX = "photo:";
const photoStorageKey = (id) => `photo_${id}`;
const isPhotoRef = (p) => typeof p === "string" && p.startsWith(PHOTO_REF_PREFIX);
const isInlinePhoto = (p) => typeof p === "string" && p.startsWith("data:");
const photoCache = new Map(); // id -> data URL (앱을 켜 둔 동안만 메모리에 보관)
const photoLoading = new Map(); // id -> Promise

function loadPhoto(id) {
  if (photoCache.has(id)) return Promise.resolve(photoCache.get(id));
  if (photoLoading.has(id)) return photoLoading.get(id);
  const p = appStorage
    .get(photoStorageKey(id), false)
    .then((r) => {
      photoLoading.delete(id);
      const v = r && r.value ? r.value : null;
      if (v) photoCache.set(id, v);
      return v;
    })
    .catch(() => {
      photoLoading.delete(id);
      return null;
    });
  photoLoading.set(id, p);
  return p;
}

function usePhotoSrc(src) {
  const id = isPhotoRef(src) ? src.slice(PHOTO_REF_PREFIX.length) : null;
  const [resolved, setResolved] = useState(() => (id ? photoCache.get(id) || null : src));
  useEffect(() => {
    if (!id) {
      setResolved(src);
      return;
    }
    let alive = true;
    const cached = photoCache.get(id);
    if (cached) {
      setResolved(cached);
      return;
    }
    setResolved(null);
    loadPhoto(id).then((v) => {
      if (alive) setResolved(v);
    });
    return () => {
      alive = false;
    };
  }, [src, id]);
  return resolved;
}

// 레시피 사진 표시용: 참조("photo:...")면 별도 문서에서 불러와서 보여줘요
function RecipePhoto({ src, alt, className, style }) {
  const resolved = usePhotoSrc(src);
  if (!resolved) {
    return <div className={className} style={{ ...(style || {}), backgroundColor: "#00000010" }} aria-label={alt} />;
  }
  return <img src={resolved} alt={alt} className={className} style={style} />;
}

// 하단 광고 배너 자리 (2026-12-25 임시 숨김 — 광고 SDK를 붙일 때 true로 바꾸면 다시 보임)
const SHOW_AD_BANNER = false;
const AD_BANNER_HEIGHT = 52;
// 하단 네비(+ 광고 배너) 바로 위에 뜨는 버튼들의 위치
const FLOATING_BUTTON_BOTTOM = 80 + (SHOW_AD_BANNER ? AD_BANNER_HEIGHT : 0);

const MAX_RECIPES = 150; // 1인당 레시피 저장 한도 (2026-12-24 결정)
const RECIPE_LIMIT_WARN_AT = 140; // 이 개수부터 남은 개수를 미리 안내

// "tip1", "TIP:", "팁", "꿀팁" 등으로 시작하는 줄을 조리팁으로 인식하기 위한 키워드 패턴
const TIP_LINE_PATTERN = /^\s*(tip\s*\d*[.:)\-]?|꿀팁\s*\d*[.:)\-]?|팁\s*\d*[.:)\-]?)/i;

function parseModelJSON(data) {
  const text = (data.content || []).map((b) => b.text || "").join("\n").trim();
  const clean = text.replace(/```json|```/g, "").trim();
  const obj = JSON.parse(clean);

  const rawSteps = Array.isArray(obj.steps) ? obj.steps.filter(Boolean) : [];
  const rawTips = Array.isArray(obj.tips) ? obj.tips.filter(Boolean) : [];

  // AI가 tips로 분류하지 못하고 steps에 남겨둔 tip 키워드 줄을 한 번 더 걸러내기
  const steps = [];
  const tipsFromSteps = [];
  rawSteps.forEach((s) => {
    if (TIP_LINE_PATTERN.test(s)) {
      tipsFromSteps.push(s);
    } else {
      steps.push(s);
    }
  });

  const tips = [...rawTips, ...tipsFromSteps];

  return {
    title: obj.title || "제목 없음",
    category: CATEGORIES.includes(obj.category) ? obj.category : "기타",
    ingredients: Array.isArray(obj.ingredients) && obj.ingredients.length
      ? obj.ingredients.map((i) => ({ id: uid(), name: i.name || "", amount: i.amount || "", isSauce: !!i.isSauce }))
      : [{ id: uid(), name: "", amount: "", isSauce: false }],
    steps: steps.length ? steps : [""],
    tips: tips.join("\n"),
  };
}

function TEXT_PROMPT(text) {
  return `아래는 요리 영상/게시물의 제목, 설명, 댓글 등에서 가져온 텍스트입니다. 이 내용을 분석해서 레시피 정보를 아래 JSON 형식으로만 응답하세요. 다른 설명이나 코드블록 표시 없이 JSON 객체 하나만 출력하세요.

중요한 규칙:
- "tip1", "TIP", "팁", "꿀팁"처럼 표시되어 있거나, 순서상 조리 단계가 아니라 보충 설명·대체재료 안내인 문장은 steps가 아니라 tips 배열에 넣으세요.
- steps에는 실제로 순서대로 따라 하는 조리 동작만 남기세요.
- 재료 중 "양념", "양념장", "소스", "드레싱" 등으로 별도로 묶여 있는 재료는 isSauce를 true로, 그 외 일반 재료는 isSauce를 false로 표시하세요. 별도로 묶인 양념 그룹이 없으면 모든 재료를 isSauce: false로 두세요.

{"title":"요리 이름","category":"한식|중식|일식|양식|디저트|기타","ingredients":[{"name":"재료명","amount":"수량과 단위, 예: 700g, 1개, 3큰술","isSauce":false}],"steps":["조리 순서 설명"],"tips":["조리팁 설명"]}

텍스트:
"""${text}"""`;
}

const IMAGE_PROMPT = `이 이미지(들)는 요리 레시피와 관련된 스크린샷(인스타그램/유튜브 댓글, 게시물 본문, 캡션 등)입니다. 스크린샷이 여러 장이면 같은 레시피의 이어지는 내용일 수 있으니, 순서와 상관없이 모든 이미지의 내용을 종합해서 빠짐없이 하나의 레시피로 정리하세요.

중요한 규칙:
- 이미지에 적힌 재료명과 수량·단위(예: 700g, 3꼬집, 4T, 1개)는 절대 임의로 바꾸거나 생략하지 말고 화면에 보이는 그대로 옮기세요.
- 수량이 실제로 안 보이는 재료만 amount를 빈 문자열로 두세요. 보이는데 "적당량"으로 뭉뚱그리지 마세요.
- 조리 도구(후라이팬 등)는 재료 목록에 넣지 마세요.
- "tip1", "TIP", "팁", "꿀팁"처럼 표시되어 있거나, 순서상 조리 단계가 아니라 보충 설명·대체재료 안내인 문장은 steps가 아니라 tips 배열에 넣으세요.
- 재료 중 "양념", "양념장", "소스", "드레싱" 등으로 별도로 묶여 있는 재료는 isSauce를 true로, 그 외 일반 재료는 isSauce를 false로 표시하세요. 별도로 묶인 양념 그룹이 없으면 모든 재료를 isSauce: false로 두세요.

아래 JSON 형식으로만 응답하세요. 다른 설명 없이 JSON 객체 하나만 출력하세요.

{"title":"요리 이름","category":"한식|중식|일식|양식|디저트|기타","ingredients":[{"name":"재료명","amount":"수량과 단위","isSauce":false}],"steps":["조리 순서"],"tips":["조리팁 설명"]}`;

async function callClaude(content) {
  const res = await fetch("/api/recipe/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  const data = await res.json();
  if (data.error) {
    throw new Error(data.error);
  }
  return parseModelJSON(data);
}

function Chip({ active, children, onClick, style }) {
  return (
    <button
      onClick={onClick}
      className="px-3 py-1.5 rounded-full text-sm whitespace-nowrap shrink-0 transition-colors"
      style={{
        backgroundColor: active ? C.ember : C.raised,
        color: active ? C.ink : C.muted,
        border: `1px solid ${active ? C.ember : C.line}`,
        fontFamily: "'Gowun Dodum', sans-serif",
        fontWeight: 700,
        ...style,
      }}
    >
      {children}
    </button>
  );
}

// 재료명으로 쿠팡 검색 결과 페이지 URL을 만들어요. (마켓컬리는 2027-01-02에 일단 뺐어요)
// 나중에 파트너스 딥링크로 바꿀 때는 아래 쿠팡 함수들만 수정하면 돼요.
// COUPANG_PARTNERS_ID: 쿠팡 파트너스 가입 시 발급된 ID (AF로 시작), lptag 파라미터로
// 붙여서 이 링크로 발생한 구매에 수수료가 연결되도록 함.
const COUPANG_PARTNERS_ID = "AF2277815";

function getCoupangSearchUrl(query) {
  return `https://www.coupang.com/np/search?q=${encodeURIComponent(query)}&lptag=${COUPANG_PARTNERS_ID}`;
}

// 쿠팡 앱 전용 주소. 웹 주소는 폰이 크롬으로 열어 쿠팡 앱 로그인이 이어지지 않아서 앱을 먼저 연다.
// (공식 문서에 없는 주소이고, 이 경로의 파트너스 수수료 인정 여부는 확인 필요 — 2026-12-25)
function getCoupangAppSearchUrl(query) {
  return `coupang://search?q=${encodeURIComponent(query)}&lptag=${COUPANG_PARTNERS_ID}`;
}

// 안드로이드 앱(Capacitor WebView) 안에서 window.open으로 쿠팡 같은 외부
// 사이트를 열면, 그 요청이 일반 브라우저가 아니라 인앱 웹뷰에서 온 것으로 보여
// "사용권한이 없습니다" 같은 접근 차단 페이지가 뜬다. 네이티브 앱에서는
// @capacitor/browser로 진짜 시스템 브라우저(크롬 커스텀 탭 등)를 띄워 우회하고,
// 일반 웹(PWA)에서는 그대로 window.open을 쓴다.
async function openInNewTab(url) {
  if (Capacitor.isNativePlatform()) {
    try {
      await Browser.open({ url });
      return;
    } catch (e) {
      // 네이티브 브라우저 실행에 실패하면 기존 방식으로라도 시도해요.
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

// ---- 장보기 목록 알림 ----
// 장바구니에서 고른 재료를 알림창에 메모장처럼 띄워두고 쇼핑몰(앱)로 한 번만 넘어가게 한다.
// 알림 플러그인은 v1.2(versionCode 8) 이후 앱에만 들어 있으므로, 이전 버전 앱(원격 로딩으로
// 같은 웹 코드를 받음)이나 일반 웹에서는 버튼 자체를 숨긴다.
const CART_UNDO_MS = 6000; // "되돌리기" 안내가 떠 있는 시간
const SHOPPING_NOTIF_ID = 4201;
const SHOPPING_NOTIF_CHANNEL_ID = "shopping_list_v2";
const SHOPPING_NOTIF_ACTION_TYPE = "COOKMARK_SHOPPING";
const SHOPPING_NOTIF_GUIDE_KEY = "ck_shoppingNotifGuideSeen";
const SHOPPING_NOTIF_STORAGE_KEY = "ck_shoppingNotifItems";

function canUseShoppingNotif() {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("LocalNotifications");
}

function shoppingNotifLine(item) {
  return item.amount ? `${item.name} ${item.amount}` : item.name;
}

let shoppingNotifSetupDone = false;
async function ensureShoppingNotifSetup() {
  if (shoppingNotifSetupDone) return;
  await LocalNotifications.createChannel({
    id: SHOPPING_NOTIF_CHANNEL_ID,
    name: "장보기 목록",
    description: "쇼핑몰에서 장볼 때 볼 수 있게 띄워두는 재료 목록",
    importance: 4, // 잠금화면과 팝업에도 보이게 (무음 알림은 삼성 "소리 알림만 표시" 설정에서 잠금화면에 안 나옴)
    visibility: 1, // 잠금화면에서 내용까지 표시
    // 소리는 내지 않아요. 앱에 없는 소리 이름이라 재생할 게 없어 조용해요.
    // (다음 앱 버전에서 res/raw/shopping_silent 무음 파일을 넣으면 더 확실해져요)
    sound: "shopping_silent.ogg",
    vibration: false,
  });
  // 예전 무음 채널은 지워요. 만든 채널의 중요도는 나중에 바꿀 수 없어서 새 채널로 옮겼어요.
  await LocalNotifications.deleteChannel({ id: "shopping" }).catch(() => {});
  await LocalNotifications.registerActionTypes({
    types: [{ id: SHOPPING_NOTIF_ACTION_TYPE, actions: [{ id: "edit", title: "장바구니 수정" }] }],
  });
  shoppingNotifSetupDone = true;
}

async function showShoppingNotification(items) {
  const lines = items.map(shoppingNotifLine);
  await LocalNotifications.schedule({
    notifications: [
      {
        id: SHOPPING_NOTIF_ID,
        channelId: SHOPPING_NOTIF_CHANNEL_ID,
        // 바로 띄우는 알림이라 정확한 알람이 필요 없음. 빼면(기본값 true) 플러그인이
        // 켤 수도 없는 "알람 및 리마인더" 권한 화면을 열어버림
        isExactNotification: false,
        title: `🛒 쿡마크 장보기 (${items.length})`,
        // 한 줄에 하나씩(inboxList) 보내면 폰에서 6개까지만 보여서, "/"로 이어 붙여 한 번에 보여줌
        body: lines.join(" / "),
        largeBody: lines.join(" / "),
        autoCancel: false, // 알림을 눌러 장바구니로 가도 목록은 그대로 남김 (옆으로 밀어서 닫기)
        actionTypeId: SHOPPING_NOTIF_ACTION_TYPE,
        extra: { target: "shopping" },
      },
    ],
  });
}

async function isShoppingNotifShowing() {
  try {
    const { notifications } = await LocalNotifications.getDeliveredNotifications();
    return (notifications || []).some((n) => n.id === SHOPPING_NOTIF_ID);
  } catch (e) {
    return false;
  }
}

function loadShoppingNotifItems() {
  try {
    const raw = window.localStorage.getItem(SHOPPING_NOTIF_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    return null;
  }
}

function saveShoppingNotifItems(items) {
  try {
    if (items && items.length) window.localStorage.setItem(SHOPPING_NOTIF_STORAGE_KEY, JSON.stringify(items));
    else window.localStorage.removeItem(SHOPPING_NOTIF_STORAGE_KEY);
  } catch (e) {}
}

// 쇼핑몰은 가능하면 설치된 앱으로 연다. 앱 전용 주소(appUrl)가 있으면 그것부터 시도하고,
// 앱이 없거나 실패하면 웹 주소로, 그것도 안 되면 기존처럼 크롬 탭으로 연다.
async function openInShoppingApp(url, appUrl) {
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("AppLauncher")) {
    for (const target of [appUrl, url]) {
      if (!target) continue;
      try {
        const { completed } = await AppLauncher.openUrl({ url: target });
        if (completed) return;
      } catch (e) {}
    }
  }
  await openInNewTab(url);
}

function openCoupangSearch(query) {
  return openInShoppingApp(getCoupangSearchUrl(query), getCoupangAppSearchUrl(query));
}

// 쿠키 AI 채팅 트리거 버튼 — public/icons/cookie-icon.png가 이미 원형 배경을 포함하고
// 있어서, 버튼은 그 이미지를 rounded-full로 자른 원 안에 그대로 채워 넣기만 한다.
function CookieAiButton({ onClick, ariaLabel }) {
  return (
    <button
      onClick={onClick}
      aria-label={ariaLabel}
      className="pointer-events-auto w-14 h-14 rounded-full overflow-hidden shrink-0"
      style={{ boxShadow: "0 4px 14px #00000055" }}
    >
      <img src="/icons/cookie-icon.png" alt="쿠키" className="w-full h-full object-cover" />
    </button>
  );
}

function ReceiptRow({ name, amount, mono = true }) {
  return (
    <div className="flex items-baseline gap-2 py-1.5">
      <span style={{ color: C.paper, fontFamily: "'Gowun Dodum', sans-serif", minWidth: 0 }}>{name}</span>
      <span className="flex-1" style={{ borderBottom: `1px dotted ${C.line}`, transform: "translateY(-3px)" }} />
      <span
        style={{
          color: C.turmeric,
          fontFamily: mono ? "'IBM Plex Mono', monospace" : "inherit",
          fontWeight: 600,
          fontSize: 14,
          whiteSpace: "nowrap",
          flexShrink: 0,
        }}
      >
        {amount}
      </span>
    </div>
  );
}

function SettingsRow({ Icon, iconBg, title, subtitle, onClick, last = false }) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-3 px-4 py-3.5 text-left"
      style={{ borderBottom: last ? "none" : `1px solid ${C.line}` }}
    >
      <div
        className="flex items-center justify-center rounded-xl shrink-0"
        style={{ width: 40, height: 40, backgroundColor: iconBg || C.emberSoft }}
      >
        <Icon size={18} color={C.ember} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold truncate" style={{ color: C.paper }}>{title}</p>
        {subtitle && <p className="text-xs truncate mt-0.5" style={{ color: C.muted }}>{subtitle}</p>}
      </div>
      <ChevronRight size={18} color={C.muted} />
    </button>
  );
}

export default function RecipeKeeper() {
  // ---- 로그인 상태 (undefined: 확인 중, null: 로그아웃, 객체: 로그인됨) ----
  const [user, setUser] = useState(undefined);
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setUser(u));
    return () => unsub();
  }, []);

  const [view, setView] = useState("home");

  // ---- 안드로이드/브라우저 뒤로가기 버튼 연동 ----
  // 화면을 이동할 때마다 브라우저 히스토리에 기록을 남겨서, 뒤로가기를 누르면
  // 앱이 꺼지는 대신 이전 화면으로 돌아가도록 만들어요.
  // 더 돌아갈 화면이 없을 때(홈 화면)만 "한번 더 누르면 종료" 안내를 띄워요.
  const [showExitToast, setShowExitToast] = useState(false);
  const viewHistoryRef = useRef([]);
  const prevViewRef = useRef(view);
  const isBackNavRef = useRef(false);
  const isFirstRenderRef = useRef(true);
  const exitTimerRef = useRef(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const pendingLeaveConfirmedRef = useRef(false);
  const [showLeaveEditConfirm, setShowLeaveEditConfirm] = useState(false);
  // 뒤로가기를 누를 때 화면 이동보다 먼저 닫아야 하는 팝업/시트들의 최신 상태를 담아두는 ref
  const showAddSheetRef = useRef(false);
  const confirmDeleteIdRef = useRef(null);
  const showFolderManageRef = useRef(false);
  const confirmDeleteFolderRef = useRef(null);
  const showMoveFolderRef = useRef(false);
  const showCategoryManageRef = useRef(false);
  const showShareFeatureInfoRef = useRef(false);
  const confirmDeleteCategoryRef = useRef(null);
  const showChatSheetRef = useRef(false);
  // 재료 구매 시트도 같은 방식으로 뒤로가기 체인에 편입
  const showPurchaseSheetRef = useRef(false);
  const showGuestLogoutConfirmRef = useRef(false);
  const showLogoutConfirmRef = useRef(false);
  const showDeleteAccountRef = useRef(false);
  const showCartAddRef = useRef(false);
  const showMergeInfoRef = useRef(false);
  const showNotifGuideRef = useRef(false);
  // 로그인 직후 레시피를 서버에서 불러오다 실패했을 때, 그 직후에 자동으로
  // 실행되는 "저장" 이펙트가 빈 목록을 그대로 서버에 덮어쓰지 않도록 막는 플래그
  const skipNextRecipesSaveRef = useRef(false);
  // 사진 분리 저장: 진행 중 여부, 마지막으로 저장된 레시피들이 참조하던 사진 id 목록
  const extractingPhotosRef = useRef(false);
  const savedPhotoIdsRef = useRef(null);
  // 저장 실패 알림 / 레시피 개수 한도 시트
  const [saveError, setSaveError] = useState(false);
  const [closingSaveError, setClosingSaveError] = useState(false);
  const [showRecipeLimit, setShowRecipeLimit] = useState(false);
  const [closingRecipeLimit, setClosingRecipeLimit] = useState(false);
  // ---- 온보딩 슬라이드 / 코치마크 ----
  const showOnboardingRef = useRef(false);
  const showCoachmarkRef = useRef(false);
  const coachStepRef = useRef(0);
  const onboardTouchRef = useRef(null);
  const rootRef = useRef(null);
  const homeSearchBtnRef = useRef(null);
  const addBtnRef = useRef(null);
  const cartBtnRef = useRef(null);
  const featureBtnRef = useRef(null);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      pushBackGuard(6);
      return;
    }
    if (isBackNavRef.current) {
      isBackNavRef.current = false;
      prevViewRef.current = view;
      return;
    }
    if (view === "home") {
      // 홈은 항상 기준점(루트)으로 취급해서, 하단 탭 등으로 홈에 돌아왔을 때
      // 예전 화면 기록이 남아있어 종료 안내가 안 뜨는 문제를 막아요.
      viewHistoryRef.current = [];
    } else {
      viewHistoryRef.current.push(prevViewRef.current);
    }
    pushBackGuard();
    prevViewRef.current = view;
  }, [view]);

  // 검색 화면을 나갈 때(뒤로가기, 하단 탭 등 방법 상관없이) 입력했던 검색어를 초기화해요.
  const lastViewForSearchResetRef = useRef(view);
  useEffect(() => {
    if (lastViewForSearchResetRef.current === "search" && view !== "search") {
      setSearch("");
    }
    lastViewForSearchResetRef.current = view;
  }, [view]);

  useEffect(() => {
    const canUseNativeApp = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("App");
    function handlePopState() {
      // 열려있는 팝업/시트가 있으면 화면 이동보다 그것부터 닫아요.
      // 코치마크가 떠있으면 뒤로가기로 코치마크부터 처리해요.
      if (showCoachmarkRef.current) {
        pushBackGuard();
        // 첫 단계가 아니면 이전 단계로, 첫 단계에서만 닫아요.
        if (coachStepRef.current > 0) setCoachStep((s) => Math.max(s - 1, 0));
        else closeCoachmark();
        return;
      }
      // 온보딩 중에는 뒤로가기로 앱을 나가지 않고, 이전 슬라이드로만 이동해요.
      if (showOnboardingRef.current) {
        pushBackGuard();
        setOnboardDir("back");
        setOnboardIndex((i) => (i > 0 ? i - 1 : i));
        return;
      }
      // (레시피 담기 시트 위에 떠있는 새로운기능 안내 배너가 있으면 그것부터 먼저 닫아요.)
      if (showShareFeatureInfoRef.current) {
        pushBackGuard();
        closeShareFeatureInfo();
        return;
      }
      if (showAddSheetRef.current) {
        pushBackGuard();
        closeAddSheet();
        return;
      }
      if (showChatSheetRef.current) {
        pushBackGuard();
        closeChatSheet();
        return;
      }
      if (showCartAddRef.current) {
        pushBackGuard();
        closeCartAdd();
        return;
      }
      if (showNotifGuideRef.current) {
        pushBackGuard();
        closeNotifGuide();
        return;
      }
      if (showMergeInfoRef.current) {
        pushBackGuard();
        closeMergeInfo();
        return;
      }
      if (showPurchaseSheetRef.current) {
        pushBackGuard();
        closePurchaseSheet();
        return;
      }
      if (confirmDeleteIdRef.current) {
        pushBackGuard();
        setConfirmDeleteId(null);
        return;
      }
      if (showFolderManageRef.current) {
        pushBackGuard();
        closeFolderManage();
        return;
      }
      if (confirmDeleteFolderRef.current) {
        pushBackGuard();
        setConfirmDeleteFolder(null);
        return;
      }
      if (showMoveFolderRef.current) {
        pushBackGuard();
        setShowMoveFolder(false);
        return;
      }
      if (showCategoryManageRef.current) {
        pushBackGuard();
        closeCategoryManage();
        return;
      }
      if (confirmDeleteCategoryRef.current) {
        pushBackGuard();
        setConfirmDeleteCategory(null);
        return;
      }
      if (showGuestLogoutConfirmRef.current) {
        pushBackGuard();
        closeGuestLogoutConfirm();
        return;
      }
      if (showLogoutConfirmRef.current) {
        pushBackGuard();
        closeLogoutConfirm();
        return;
      }
      if (showDeleteAccountRef.current) {
        pushBackGuard();
        closeDeleteAccount();
        return;
      }
      if (viewRef.current === "preview" && !pendingLeaveConfirmedRef.current) {
        // 레시피 작성/수정 화면에서는 뒤로가기를 바로 허용하지 않고 확인부터 받아요.
        pushBackGuard();
        setShowLeaveEditConfirm(true);
        return;
      }
      pendingLeaveConfirmedRef.current = false;
      if (viewHistoryRef.current.length > 0) {
        const prev = viewHistoryRef.current.pop();
        isBackNavRef.current = true;
        setView(prev);
        return;
      }
      // 더 이상 돌아갈 화면이 없음 = 홈 화면. 두 번째 뒤로가기까지는 종료를 막고 안내만 보여줘요.
      // 안내가 떠있는 동안 한번 더 누르면 앱을 종료해요. 가짜 히스토리가 여러 개 쌓여 있고
      // Capacitor도 스스로 앱을 닫지 않아서, 앱에서는 exitApp을 직접 불러야 해요.
      if (exitTimerRef.current && canUseNativeApp) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
        setShowExitToast(false);
        CapacitorApp.exitApp();
        return;
      }
      setShowExitToast(true);
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
      exitTimerRef.current = setTimeout(() => {
        setShowExitToast(false);
        pushBackGuard();
        exitTimerRef.current = null;
      }, 2000);
    }
    window.addEventListener("popstate", handlePopState);
    // 안드로이드 앱: 더 돌아갈 히스토리가 없으면 popstate가 오지 않으므로, 그때는 직접 처리해요.
    const backListener = canUseNativeApp
      ? CapacitorApp.addListener("backButton", ({ canGoBack }) => {
          if (canGoBack) window.history.back();
          else handlePopState();
        })
      : null;
    return () => {
      window.removeEventListener("popstate", handlePopState);
      if (backListener) backListener.then((l) => l.remove()).catch(() => {});
    };
  }, []);

  const [recipes, setRecipes] = useState([]);
  const [folders, setFolders] = useState(DEFAULT_FOLDERS);
  const [activeFolder, setActiveFolder] = useState("전체");
  const [categories, setCategories] = useState(CATEGORIES);
  const [activeCategory, setActiveCategory] = useState("전체");
  const [shoppingList, setShoppingList] = useState([]);
  // 재료 구매 시트 — 장바구니와 레시피 상세가 같이 써요.
  const [showPurchaseSheet, setShowPurchaseSheet] = useState(false);
  const [closingPurchaseSheet, setClosingPurchaseSheet] = useState(false);
  const [purchaseSheetItems, setPurchaseSheetItems] = useState([]); // [{id, name, amount}]
  const closePurchaseSheet = useCallback(() => {
    setClosingPurchaseSheet(true);
    setTimeout(() => {
      setShowPurchaseSheet(false);
      setClosingPurchaseSheet(false);
    }, 260);
  }, []);
  const [cartAddedFlash, setCartAddedFlash] = useState(false);
  const [shareFlash, setShareFlash] = useState(false);
  const [manualItemName, setManualItemName] = useState("");
  const [manualItemAmount, setManualItemAmount] = useState("");
  // ---- 장바구니: 재료 추가 시트 / 자동정리 설명 시트 / 아래쪽 안내(되돌리기) ----
  const [showCartAdd, setShowCartAdd] = useState(false);
  const [closingCartAdd, setClosingCartAdd] = useState(false);
  const [cartAddedName, setCartAddedName] = useState("");
  const cartAddInputRef = useRef(null);
  const closeCartAdd = useCallback(() => {
    setClosingCartAdd(true);
    setTimeout(() => {
      setShowCartAdd(false);
      setClosingCartAdd(false);
      setCartAddedName("");
    }, 260);
  }, []);
  const [showMergeInfo, setShowMergeInfo] = useState(false);
  const [closingMergeInfo, setClosingMergeInfo] = useState(false);
  const closeMergeInfo = useCallback(() => {
    setClosingMergeInfo(true);
    setTimeout(() => {
      setShowMergeInfo(false);
      setClosingMergeInfo(false);
    }, 260);
  }, []);
  showCartAddRef.current = showCartAdd;
  showMergeInfoRef.current = showMergeInfo;
  // 잠금화면에서 장보기 목록을 보는 방법 안내 — 처음 알림을 띄웠을 때 한 번, 그 뒤로는 ⓘ를 눌러서.
  const [showNotifGuide, setShowNotifGuide] = useState(false);
  const [closingNotifGuide, setClosingNotifGuide] = useState(false);
  const closeNotifGuide = useCallback(() => {
    setClosingNotifGuide(true);
    setTimeout(() => {
      setShowNotifGuide(false);
      setClosingNotifGuide(false);
    }, 260);
  }, []);
  showNotifGuideRef.current = showNotifGuide;
  // 알림에 띄우거나 구매할 재료로 고른 항목들의 id (앱을 다시 켜면 모두 풀린 상태로 시작)
  const [notifSelectedIds, setNotifSelectedIds] = useState([]);
  // { text, undo } — undo가 있으면 [되돌리기] 버튼을 보여줘요.
  const [cartToast, setCartToast] = useState(null);
  const [cartToastVisible, setCartToastVisible] = useState(false);
  const cartToastTimerRef = useRef(null);
  function showCartToast(toast, ms) {
    clearTimeout(cartToastTimerRef.current);
    setCartToast(toast);
    setCartToastVisible(true);
    cartToastTimerRef.current = setTimeout(() => setCartToastVisible(false), ms);
  }

  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState("정리하는 중...");
  const [loadError, setLoadError] = useState("");
  const [showAddSheet, setShowAddSheet] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [showFolderManage, setShowFolderManage] = useState(false);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState(null);
  const [showMoveFolder, setShowMoveFolder] = useState(false);
  const [showCategoryManage, setShowCategoryManage] = useState(false);
  const [confirmDeleteCategory, setConfirmDeleteCategory] = useState(null);
  // 게스트(익명) 계정이 로그아웃하면 데이터가 영구 삭제되므로 확인 시트를 먼저 보여줌
  const [showGuestLogoutConfirm, setShowGuestLogoutConfirm] = useState(false);
  const [guestLinkLoading, setGuestLinkLoading] = useState(false);
  const [guestLinkError, setGuestLinkError] = useState("");
  showGuestLogoutConfirmRef.current = showGuestLogoutConfirm;
  // 닫힐 때 아래로 슥 내려가는 애니메이션을 보여주기 위한 상태 (실제 unmount 전까지 true)
  const [closingAddSheet, setClosingAddSheet] = useState(false);
  const [closingFolderManage, setClosingFolderManage] = useState(false);
  const [closingCategoryManage, setClosingCategoryManage] = useState(false);
  const [closingGuestLogoutConfirm, setClosingGuestLogoutConfirm] = useState(false);
  // 일반(구글) 계정 로그아웃 확인 시트
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [closingLogoutConfirm, setClosingLogoutConfirm] = useState(false);
  showLogoutConfirmRef.current = showLogoutConfirm;
  // 회원 탈퇴(게스트는 "데이터 삭제") 확인 시트
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [closingDeleteAccount, setClosingDeleteAccount] = useState(false);
  const [deleteAccountStatus, setDeleteAccountStatus] = useState("idle"); // idle | deleting | done
  const [deleteAccountError, setDeleteAccountError] = useState("");
  showDeleteAccountRef.current = showDeleteAccount;
  const deleteAccountStatusRef = useRef("idle");
  deleteAccountStatusRef.current = deleteAccountStatus;
  const [showShareFeatureInfo, setShowShareFeatureInfo] = useState(false);
  const [closingShareFeatureInfo, setClosingShareFeatureInfo] = useState(false);
  const closeShareFeatureInfo = useCallback(() => {
    setClosingShareFeatureInfo(true);
    setTimeout(() => {
      setShowShareFeatureInfo(false);
      setClosingShareFeatureInfo(false);
    }, 260);
  }, []);
  // ---- 온보딩 슬라이드 ----
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [closingOnboarding, setClosingOnboarding] = useState(false);
  const [onboardIndex, setOnboardIndex] = useState(0);
  const [onboardDir, setOnboardDir] = useState("next"); // 슬라이드가 움직이는 방향
  const closeOnboarding = useCallback((markSeen) => {
    setClosingOnboarding(true);
    setTimeout(() => {
      setShowOnboarding(false);
      setClosingOnboarding(false);
      setOnboardIndex(0);
      setOnboardDir("next");
      if (markSeen) {
        appStorage.set("hasSeenOnboarding", "true", false).catch(() => {});
        setView("home");
        setCoachStep(0);
        setShowCoachmark(true);
      }
    }, 280);
  }, []);
  // ---- 코치마크 (+ 버튼 / 재료검색 / 장바구니) ----
  const [showCoachmark, setShowCoachmark] = useState(false);
  const [closingCoachmark, setClosingCoachmark] = useState(false);
  const [coachStep, setCoachStep] = useState(0);
  const closeCoachmark = useCallback(() => {
    setClosingCoachmark(true);
    setTimeout(() => {
      setShowCoachmark(false);
      setClosingCoachmark(false);
    }, 220);
  }, []);
  const closeAddSheet = useCallback(() => {
    setClosingAddSheet(true);
    setTimeout(() => {
      setShowAddSheet(false);
      setClosingAddSheet(false);
      setShowTextBox(false);
      setShowLinkBox(false);
      setLoadError("");
    }, 260);
  }, []);
  const closeFolderManage = useCallback(() => {
    setClosingFolderManage(true);
    setTimeout(() => {
      setShowFolderManage(false);
      setClosingFolderManage(false);
    }, 260);
  }, []);
  const closeCategoryManage = useCallback(() => {
    setClosingCategoryManage(true);
    setTimeout(() => {
      setShowCategoryManage(false);
      setClosingCategoryManage(false);
    }, 260);
  }, []);
  const closeGuestLogoutConfirm = useCallback(() => {
    setClosingGuestLogoutConfirm(true);
    setTimeout(() => {
      setShowGuestLogoutConfirm(false);
      setClosingGuestLogoutConfirm(false);
      setGuestLinkError("");
    }, 260);
  }, []);
  const closeLogoutConfirm = useCallback(() => {
    setClosingLogoutConfirm(true);
    setTimeout(() => {
      setShowLogoutConfirm(false);
      setClosingLogoutConfirm(false);
    }, 260);
  }, []);
  const closeDeleteAccount = useCallback(() => {
    // 삭제가 진행 중이거나 끝난 뒤에는 시트를 닫지 않음 (완료 후 자동으로 로그인 화면으로 이동)
    if (deleteAccountStatusRef.current !== "idle") return;
    setClosingDeleteAccount(true);
    setTimeout(() => {
      setShowDeleteAccount(false);
      setClosingDeleteAccount(false);
      setDeleteAccountError("");
    }, 260);
  }, []);
  function handleLogoutClick() {
    if (user?.isAnonymous) {
      setGuestLinkError("");
      setShowGuestLogoutConfirm(true);
    } else {
      setShowLogoutConfirm(true);
    }
  }
  function handleConfirmLogout() {
    // 시트를 닫아 두고 로그아웃해야, 다시 로그인했을 때 시트가 떠 있지 않아요.
    setShowLogoutConfirm(false);
    setClosingLogoutConfirm(false);
    signOut(auth);
  }
  // 로그아웃이 실제로 일어나는 두 경로(데이터 포기하고 로그아웃 / 구글 연결 후
  // 로그아웃) 공통 마무리 — 시트를 열림 상태로 남겨두면, 로그아웃 직후 새로
  // 게스트로 로그인했을 때 이 시트가 그대로 다시 나타나는 버그가 있었음.
  function resetGuestLogoutConfirmState() {
    setShowGuestLogoutConfirm(false);
    setClosingGuestLogoutConfirm(false);
    setGuestLinkError("");
  }
  function handleContinueGuestLogout() {
    resetGuestLogoutConfirmState();
    signOut(auth);
  }
  function openDeleteAccount() {
    setDeleteAccountError("");
    setDeleteAccountStatus("idle");
    setShowDeleteAccount(true);
  }
  // 회원 탈퇴 / 게스트 데이터 삭제: 서버 함수(delete-account)가 Firestore users/{uid} 전체와
  // Firebase 인증 계정을 지운다. 끝나면 기기의 Firestore 캐시까지 비우고 처음 화면으로 새로 연다.
  async function handleDeleteAccount() {
    if (deleteAccountStatusRef.current !== "idle") return;
    setDeleteAccountError("");
    setDeleteAccountStatus("deleting");
    const prevUid = appStorageUid;
    try {
      const current = auth.currentUser;
      if (!current) {
        throw new Error("로그인 정보를 찾을 수 없어요. 다시 로그인한 뒤 시도해 주세요.");
      }
      const idToken = await current.getIdToken(true);
      // 삭제 도중·직후에 자동 저장 이펙트가 데이터를 다시 만들지 않도록 저장 경로를 막아둠
      setAppStorageUid(null);
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "삭제 처리에 실패했어요. 잠시 후 다시 시도해 주세요.");
      }
      setDeleteAccountStatus("done");
      setTimeout(async () => {
        try { await signOut(auth); } catch (e) {}
        try {
          await terminate(db);
          await clearIndexedDbPersistence(db);
        } catch (e) {}
        window.location.replace("/");
      }, 1500);
    } catch (err) {
      setAppStorageUid(prevUid);
      setDeleteAccountStatus("idle");
      setDeleteAccountError(err?.message || "삭제 처리에 실패했어요. 잠시 후 다시 시도해 주세요.");
    }
  }
  function isUserCancelledGoogleLink(err) {
    if (err?.code === "auth/popup-closed-by-user" || err?.code === "auth/cancelled-popup-request") {
      return true;
    }
    // 네이티브 플러그인은 표준 firebase auth 에러 코드 없이 취소 메시지만 던짐
    return /cancel/i.test(String(err?.message || ""));
  }
  async function handleLinkGoogleAndLogout() {
    setGuestLinkError("");
    setGuestLinkLoading(true);
    try {
      if (Capacitor.isNativePlatform()) {
        // 안드로이드 앱: 로그인 화면과 동일하게 OS 네이티브 구글 계정 선택 UI 사용
        const { credential } = await FirebaseAuthentication.signInWithGoogle({
          useCredentialManager: false,
        });
        if (!credential?.idToken) {
          throw new Error("구글 로그인 토큰을 가져오지 못했어요.");
        }
        const authCredential = GoogleAuthProvider.credential(credential.idToken);
        await linkWithCredential(auth.currentUser, authCredential);
      } else {
        const provider = new GoogleAuthProvider();
        await linkWithPopup(auth.currentUser, provider);
      }
      resetGuestLogoutConfirmState();
      await signOut(auth);
    } catch (err) {
      if (isUserCancelledGoogleLink(err)) {
        // 사용자가 계정 선택을 취소한 경우 — 에러 없이 시트로 돌아감
      } else if (err?.code === "auth/credential-already-in-use") {
        setGuestLinkError("이 구글 계정은 이미 다른 계정에서 사용 중이에요. 다른 구글 계정을 사용하거나 아래에서 '계속하기'를 선택해주세요.");
      } else {
        setGuestLinkError("구글 계정 연결에 실패했어요. 다시 시도해주세요.");
      }
    } finally {
      setGuestLinkLoading(false);
    }
  }
  const closeChatSheet = useCallback(() => {
    setClosingChatSheet(true);
    setTimeout(() => {
      setShowChatSheet(false);
      setClosingChatSheet(false);
      // 대화 기록은 Firestore에 이미 저장돼 있으니, 화면 state만 비우고 다음에 열 때 다시 불러와요
      chatStorageKeyRef.current = null;
      chatDirtyRef.current = false;
      setChatMessages([]);
      setChatInput("");
    }, 260);
  }, []);
  showAddSheetRef.current = showAddSheet;
  showPurchaseSheetRef.current = showPurchaseSheet;
  confirmDeleteIdRef.current = confirmDeleteId;
  showFolderManageRef.current = showFolderManage;
  confirmDeleteFolderRef.current = confirmDeleteFolder;
  showMoveFolderRef.current = showMoveFolder;
  showCategoryManageRef.current = showCategoryManage;
  showShareFeatureInfoRef.current = showShareFeatureInfo;
  confirmDeleteCategoryRef.current = confirmDeleteCategory;
  showOnboardingRef.current = showOnboarding;
  showCoachmarkRef.current = showCoachmark;
  coachStepRef.current = coachStep;

  // 코치마크가 짚어야 할 요소(+ 버튼 / 재료검색 / 장바구니 버튼)의 화면 위치를 계산해요.
  const [coachRect, setCoachRect] = useState(null);
  useEffect(() => {
    if (!showCoachmark) return;
    const targets = [addBtnRef, homeSearchBtnRef, cartBtnRef, featureBtnRef];
    const el = targets[coachStep] && targets[coachStep].current;
    if (!el || !rootRef.current) return;
    const raf = requestAnimationFrame(() => {
      const rootBox = rootRef.current.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      setCoachRect({
        top: box.top - rootBox.top,
        left: box.left - rootBox.left,
        width: box.width,
        height: box.height,
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [showCoachmark, coachStep]);

  const COACH_STEPS = [
    { text: "새 레시피를\n추가해요", bubble: "top" },
    { text: "재료로 레시피를\n찾아보세요", bubble: "bottom" },
    { text: "담아둔 재료는\n여기서 확인해요", bubble: "top" },
    {
      text: "다른 사용자들과 원하는 기능을\n제안하고 투표할 수 있어요",
      bubble: "bottom",
      preview: true,
    },
  ];
  function advanceCoach() {
    if (coachStep < COACH_STEPS.length - 1) setCoachStep((s) => s + 1);
    else closeCoachmark();
  }
  function retreatCoach() {
    setCoachStep((s) => Math.max(s - 1, 0));
  }
  // 등록/수정 화면에서 카테고리·폴더를 바로 추가할 때 쓰는 입력창 상태
  const [editCategoryAddOpen, setEditCategoryAddOpen] = useState(false);
  const [editNewCategoryName, setEditNewCategoryName] = useState("");
  const [editFolderAddOpen, setEditFolderAddOpen] = useState(false);
  const [editNewFolderName, setEditNewFolderName] = useState("");

  // ---- 기능 제안 (모두에게 공유되는 데이터) ----
  const [suggestions, setSuggestions] = useState([]);
  const [votedIds, setVotedIds] = useState([]);
  const [suggestionSort, setSuggestionSort] = useState("votes"); // "votes" | "recent"
  const [newSuggestionText, setNewSuggestionText] = useState("");

  // ---- 요리 모드 ----
  const [cookingIndex, setCookingIndex] = useState(0);
  const [timerSeconds, setTimerSeconds] = useState(null);
  const [timerRunning, setTimerRunning] = useState(false);
  const timerIntervalRef = useRef(null);
  const wakeLockRef = useRef(null);

  async function requestWakeLock() {
    try {
      if (navigator.wakeLock) wakeLockRef.current = await navigator.wakeLock.request("screen");
    } catch (e) {}
  }
  function releaseWakeLock() {
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }

  function requestLeaveEdit() {
    setShowLeaveEditConfirm(true);
  }
  function cancelLeaveEdit() {
    setShowLeaveEditConfirm(false);
  }
  function confirmLeaveEdit() {
    setShowLeaveEditConfirm(false);
    setDraft(null);
    setIsEditingExisting(false);
    pendingLeaveConfirmedRef.current = true;
    window.history.back();
  }

  function startCooking() {
    setCookingIndex(0);
    setView("cooking");
    requestWakeLock();
  }
  function exitCooking() {
    clearInterval(timerIntervalRef.current);
    setTimerRunning(false);
    releaseWakeLock();
    setView("detail");
  }

  useEffect(() => {
    function handleVis() {
      if (document.visibilityState === "visible" && view === "cooking" && !wakeLockRef.current) requestWakeLock();
    }
    document.addEventListener("visibilitychange", handleVis);
    return () => document.removeEventListener("visibilitychange", handleVis);
  }, [view]);

  useEffect(() => {
    return () => {
      clearInterval(timerIntervalRef.current);
      releaseWakeLock();
    };
  }, []);

  useEffect(() => {
    if (view !== "cooking") {
      clearInterval(timerIntervalRef.current);
      setTimerRunning(false);
      releaseWakeLock();
    }
  }, [view]);

  useEffect(() => {
    if (view !== "cooking" || !selectedRecipe) return;
    clearInterval(timerIntervalRef.current);
    setTimerRunning(false);
    const step = selectedRecipe.steps[cookingIndex] || "";
    setTimerSeconds(extractSeconds(step));
    // eslint-disable-next-line
  }, [cookingIndex, view]);

  function startTimer() {
    if (timerSeconds == null || timerSeconds <= 0) return;
    setTimerRunning(true);
    clearInterval(timerIntervalRef.current);
    timerIntervalRef.current = setInterval(() => {
      setTimerSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(timerIntervalRef.current);
          setTimerRunning(false);
          playBeep();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }
  function pauseTimer() {
    clearInterval(timerIntervalRef.current);
    setTimerRunning(false);
  }
  function resetTimer() {
    pauseTimer();
    if (selectedRecipe) setTimerSeconds(extractSeconds(selectedRecipe.steps[cookingIndex] || ""));
  }
  const [textInput, setTextInput] = useState("");
  const [showTextBox, setShowTextBox] = useState(false);
  const [linkInput, setLinkInput] = useState("");
  const [showLinkBox, setShowLinkBox] = useState(false);
  const [search, setSearch] = useState("");
  const [recentSearches, setRecentSearches] = useState([]);
  const [cardLayout, setCardLayout] = useState("list"); // "list" | "grid"
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newCategoryOpen, setNewCategoryOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [checkedIngredients, setCheckedIngredients] = useState({});
  // 지금 알림창에 띄워둔 장보기 목록 [{id, name, amount}] (장바구니를 고치면 알림도 같이 갱신)
  const [shoppingNotifItems, setShoppingNotifItems] = useState(() => loadShoppingNotifItems());
  const [shoppingNotifError, setShoppingNotifError] = useState("");
  const [viewServings, setViewServings] = useState(2);
  const [ready, setReady] = useState(false);
  const fileInputRef = useRef(null);
  const searchInputRef = useRef(null);

  // ---- 레시피 상세 화면의 AI 채팅 시트 ----
  const [showChatSheet, setShowChatSheet] = useState(false);
  const [closingChatSheet, setClosingChatSheet] = useState(false);
  const [chatMessages, setChatMessages] = useState([]); // { role: "user"|"assistant"|"error", content }
  const [chatContextType, setChatContextType] = useState("recipe"); // "recipe" | "cart"
  const [chatInput, setChatInput] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatCount, setChatCount] = useState(0);
  const [chatCountLoading, setChatCountLoading] = useState(false);
  const [chatGreeting, setChatGreeting] = useState(COOKIE_GREETINGS[0]);
  const chatScrollRef = useRef(null);
  const [chatHistoryLoading, setChatHistoryLoading] = useState(false);
  // 지금 열려 있는 쿠키 창의 저장 키(레시피별/장바구니). null이면 저장하지 않아요.
  const chatStorageKeyRef = useRef(null);
  // 새 메시지가 생겼을 때만 저장하도록 표시 (불러오기만 한 경우엔 다시 쓰지 않음)
  const chatDirtyRef = useRef(false);
  // showChatSheet가 이 아래에서 선언되므로, 위쪽 ref 동기화 블록이 아니라 선언 직후에 동기화해요.
  showChatSheetRef.current = showChatSheet;

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatMessages, chatSending, showChatSheet]);

  // 새 메시지가 생기면 이 레시피(또는 장바구니)의 대화 기록을 저장해요. 에러 안내 말풍선은 저장하지 않아요.
  useEffect(() => {
    const key = chatStorageKeyRef.current;
    if (!key || !chatDirtyRef.current) return;
    chatDirtyRef.current = false;
    const toSave = chatMessages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-CHAT_STORE_LIMIT);
    appStorage.set(key, JSON.stringify(toSave), false).catch(() => {});
  }, [chatMessages]);

  useEffect(() => {
    if (!user) return; // 로그인 확인 전이거나 로그아웃 상태면 아직 불러오지 않음
    setAppStorageUid(user.uid);
    setReady(false);
    // 계정 전환(로그아웃 후 다른 계정/게스트로 로그인 등) 시, 새 계정에
    // 저장된 데이터가 없는 항목은 아래에서 조건부로만 채워지기 때문에
    // 이전 계정의 값이 그대로 남아있을 수 있음 — 불러오기 시작 전에
    // 먼저 기본값으로 비워서 이전 사용자 데이터가 화면에 섞여 보이지
    // 않도록 함. (저장된 값이 있으면 아래에서 다시 채워짐)
    setRecipes([]);
    setFolders(DEFAULT_FOLDERS);
    setCategories(CATEGORIES);
    setCardLayout("list");
    setVotedIds([]);
    setShoppingList([]);
    setRecentSearches([]);
    (async () => {
      let recipesLoadFailed = false;
      try {
        const r = await appStorage.get("recipes", false);
        if (r && r.value) {
          const parsed = JSON.parse(r.value);
          // 예전 버전(사진 1장)과의 호환을 위한 마이그레이션
          const migrated = parsed.map((rec) =>
            rec.photos ? rec : { ...rec, photos: rec.photo ? [rec.photo] : [] }
          );
          const loadedIds = new Set();
          migrated.forEach((rec) => (rec.photos || []).forEach((p) => { if (isPhotoRef(p)) loadedIds.add(p.slice(PHOTO_REF_PREFIX.length)); }));
          savedPhotoIdsRef.current = loadedIds;
          setRecipes(migrated);
        }
      } catch (e) {
        recipesLoadFailed = true;
      }
      try {
        const f = await appStorage.get("folders", false);
        if (f && f.value) setFolders(JSON.parse(f.value));
      } catch (e) {}
      try {
        const cg = await appStorage.get("categories", false);
        if (cg && cg.value) {
          const parsed = JSON.parse(cg.value);
          if (Array.isArray(parsed) && parsed.length) setCategories(parsed);
        }
      } catch (e) {}
      try {
        const l = await appStorage.get("cardLayout", false);
        if (l && l.value) setCardLayout(l.value === "grid" ? "grid" : "list");
      } catch (e) {}
      try {
        const fs = await appStorage.get("featureSuggestions", true);
        if (fs && fs.value) setSuggestions(JSON.parse(fs.value));
      } catch (e) {}
      try {
        const vi = await appStorage.get("votedSuggestionIds", false);
        if (vi && vi.value) setVotedIds(JSON.parse(vi.value));
      } catch (e) {}
      try {
        const s = await appStorage.get("shoppingList", false);
        if (s && s.value) {
          const parsed = JSON.parse(s.value);
          // 체크는 이제 "알림·구매할 재료 고르기"라서, 예전에 "샀어요"로 체크해 둔 값은 풀어줘요.
          const migrated = parsed.map((item) => ({
            ...item,
            checked: false,
            recipeTitles: item.recipeTitles || (item.recipeTitle ? [item.recipeTitle] : []),
          }));
          setShoppingList(migrated);
        }
      } catch (e) {}
      try {
        const rs = await appStorage.get("recentSearches", false);
        if (rs && rs.value) setRecentSearches(JSON.parse(rs.value));
      } catch (e) {}
      try {
        const ob = await appStorage.get("hasSeenOnboarding", false);
        if (!ob || ob.value !== "true") setShowOnboarding(true);
      } catch (e) {}
      // 레시피 불러오기가 실패했다면, 다음에 이어지는 자동 저장 한 번은
      // (지금 화면에 남아있는 빈 목록으로) 건너뛰어서 서버 데이터를 지키지 않게 함
      skipNextRecipesSaveRef.current = recipesLoadFailed;
      setReady(true);
    })();
  }, [user]);

  // 안드로이드 공유 시트에서 "쿡마크"를 선택해 열렸을 때(Web Share Target),
  // 주소에 담겨 온 링크/텍스트를 한 번만 읽어서 저장해둬요.
  const [pendingShare, setPendingShare] = useState(null);
  const shareWaiting = !!pendingShare && ready && view === "preview" && !loading;
  const [showShareNotice, setShowShareNotice] = useState(false);
  useEffect(() => {
    setShowShareNotice(shareWaiting);
    if (!shareWaiting) return;
    const t = setTimeout(() => setShowShareNotice(false), 4000);
    return () => clearTimeout(t);
  }, [shareWaiting, pendingShare]);
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (!params.has("url") && !params.has("text") && !params.has("title")) return;
      const combined = [params.get("url"), params.get("text"), params.get("title")]
        .filter(Boolean)
        .join(" ")
        .trim();
      // 새로고침해도 같은 공유가 반복 실행되지 않도록 주소를 바로 정리해요.
      window.history.replaceState(null, "", window.location.pathname);
      const share = parseSharedText(combined);
      if (share) setPendingShare(share);
    } catch (e) {}
  }, []);
  // 설치용 앱: 공유 목록에서 쿡마크를 고르면 앱이 꺼져 있었든 켜져 있었든 여기로 와요.
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("ShareReceiver")) return;
    let handle;
    let removed = false;
    ShareReceiver.addListener("shareReceived", (event) => {
      const share = parseSharedText(event?.text);
      if (share) setPendingShare(share);
    }).then((h) => { if (removed) h.remove(); else handle = h; }).catch(() => {});
    return () => { removed = true; if (handle) handle.remove(); };
  }, []);

  // 데이터 로딩이 끝나면(로그인 + 기존 레시피 목록 준비 완료) 대기 중이던 공유를 처리해요.
  useEffect(() => {
    if (!ready || !pendingShare) return;
    // 레시피를 작성·수정 중이거나 다른 레시피를 정리 중이면, 그 내용이 덮이지 않게 끝날 때까지 기다려요.
    if (view === "preview" || loading) return;
    // 처음 설치한 사람은 첫 안내와 버튼 안내가 끝난 뒤에 담아요. (안내를 닫으면 홈으로 이동해서 정리한 내용이 사라져요)
    if (showOnboarding || showCoachmark) return;
    const share = pendingShare;
    setPendingShare(null);
    // 앱을 쓰던 중에 공유가 들어올 수 있어서, 열려 있던 시트를 먼저 정리해요.
    setShowPurchaseSheet(false);
    setShowCartAdd(false);
    setShowMergeInfo(false);
    setShowNotifGuide(false);
    if (showChatSheetRef.current) closeChatSheet();
    if (showFolderManageRef.current) closeFolderManage();
    if (showCategoryManageRef.current) closeCategoryManage();
    setShowTextBox(false);
    setShowLinkBox(false);
    if (share.link && isBareLink(share.link)) {
      setShowAddSheet(true);
      setShowLinkBox(true);
      setLinkInput(share.link);
      setLoadError("");
      setLoading(true);
      fetchRecipeFromLink(share.link, share.link);
    } else if (share.text) {
      // 링크를 못 찾았으면(캡션 텍스트만 공유된 경우 등) 직접입력하기에 미리 채워줘요.
      setShowAddSheet(true);
      setShowTextBox(true);
      setTextInput(share.text);
    }
  }, [ready, pendingShare, view, loading, showOnboarding, showCoachmark]);

  useEffect(() => {
    if (!ready) return;
    if (skipNextRecipesSaveRef.current) {
      // 방금 로딩 실패로 비어있는 상태일 수 있어서, 이번 한 번만 저장을 건너뜀
      skipNextRecipesSaveRef.current = false;
      return;
    }
    // 레시피 안에 사진 데이터가 직접 들어 있으면(새로 올린 사진, 예전 방식으로 저장된 사진)
    // 먼저 사진을 별도 문서로 옮기고 참조로 바꾼 뒤 저장해요. 바꾸고 나면 이 이펙트가 다시 돌면서 저장돼요.
    if (recipes.some((r) => (r.photos || []).some(isInlinePhoto))) {
      extractInlinePhotos(recipes);
      return;
    }
    const currentIds = new Set();
    recipes.forEach((r) => (r.photos || []).forEach((p) => { if (isPhotoRef(p)) currentIds.add(p.slice(PHOTO_REF_PREFIX.length)); }));
    appStorage.set("recipes", JSON.stringify(recipes), false).then((res) => {
      if (!res) {
        showSaveError();
        return;
      }
      // 레시피 삭제·사진 삭제로 더 이상 쓰지 않는 사진 문서는 지워요
      const prev = savedPhotoIdsRef.current;
      if (prev) {
        prev.forEach((id) => {
          if (!currentIds.has(id)) {
            appStorage.delete(photoStorageKey(id), false).catch(() => {});
            photoCache.delete(id);
          }
        });
      }
      savedPhotoIdsRef.current = currentIds;
    }).catch(() => showSaveError());
  }, [recipes, ready]);

  async function extractInlinePhotos(list) {
    if (extractingPhotosRef.current) return;
    extractingPhotosRef.current = true;
    const mapping = new Map();
    try {
      for (const r of list) {
        for (const p of r.photos || []) {
          if (!isInlinePhoto(p) || mapping.has(p)) continue;
          const id = uid() + uid();
          const res = await appStorage.set(photoStorageKey(id), p, false);
          if (!res) throw new Error("photo save failed");
          photoCache.set(id, p);
          mapping.set(p, PHOTO_REF_PREFIX + id);
        }
      }
    } catch (e) {
      extractingPhotosRef.current = false;
      showSaveError();
      return;
    }
    extractingPhotosRef.current = false;
    if (mapping.size === 0) return;
    setRecipes((prev) =>
      prev.map((r) =>
        (r.photos || []).some((p) => mapping.has(p))
          ? { ...r, photos: r.photos.map((p) => mapping.get(p) || p) }
          : r
      )
    );
  }

  function showSaveError() {
    setClosingSaveError(false);
    setSaveError(true);
  }
  useEffect(() => {
    if (!saveError) return;
    const t1 = setTimeout(() => setClosingSaveError(true), 3500);
    const t2 = setTimeout(() => { setSaveError(false); setClosingSaveError(false); }, 3800);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [saveError]);

  function openRecipeLimit() {
    setClosingRecipeLimit(false);
    setShowRecipeLimit(true);
  }
  function closeRecipeLimit() {
    setClosingRecipeLimit(true);
    setTimeout(() => { setShowRecipeLimit(false); setClosingRecipeLimit(false); }, 260);
  }
  // 새 레시피를 추가하려는 순간 한도를 확인. 한도면 안내 시트를 띄우고 false
  function canAddRecipe() {
    if (recipes.length >= MAX_RECIPES) {
      openRecipeLimit();
      return false;
    }
    return true;
  }
  useEffect(() => { if (ready) appStorage.set("folders", JSON.stringify(folders), false).catch(() => {}); }, [folders, ready]);
  useEffect(() => { if (ready) appStorage.set("categories", JSON.stringify(categories), false).catch(() => {}); }, [categories, ready]);
  useEffect(() => { if (ready) appStorage.set("cardLayout", cardLayout, false).catch(() => {}); }, [cardLayout, ready]);
  useEffect(() => { if (ready) appStorage.set("featureSuggestions", JSON.stringify(suggestions), true).catch(() => {}); }, [suggestions, ready]);
  useEffect(() => { if (ready) appStorage.set("votedSuggestionIds", JSON.stringify(votedIds), false).catch(() => {}); }, [votedIds, ready]);
  useEffect(() => { if (ready) appStorage.set("recentSearches", JSON.stringify(recentSearches), false).catch(() => {}); }, [recentSearches, ready]);

  function addRecentSearch(term) {
    const t = (term || "").trim();
    if (!t) return;
    setRecentSearches((prev) => [t, ...prev.filter((s) => s !== t)].slice(0, 10));
  }
  function removeRecentSearch(term) {
    setRecentSearches((prev) => prev.filter((s) => s !== term));
  }
  function clearRecentSearches() {
    setRecentSearches([]);
  }

  function addSuggestion() {
    const text = newSuggestionText.trim();
    if (!text) return;
    const item = { id: uid(), text, votes: 1, createdAt: Date.now() };
    setSuggestions((prev) => [item, ...prev]);
    setVotedIds((prev) => [...prev, item.id]);
    setNewSuggestionText("");
  }

  function toggleVote(id) {
    const already = votedIds.includes(id);
    setSuggestions((prev) => prev.map((s) => (s.id === id ? { ...s, votes: s.votes + (already ? -1 : 1) } : s)));
    setVotedIds((prev) => (already ? prev.filter((v) => v !== id) : [...prev, id]));
  }
  useEffect(() => { if (ready) appStorage.set("shoppingList", JSON.stringify(shoppingList), false).catch(() => {}); }, [shoppingList, ready]);

  // 장보기 알림을 누르거나 [장바구니 수정]을 누르면 쿡마크 장바구니 화면으로 바로 이동
  useEffect(() => {
    if (!canUseShoppingNotif()) return;
    let handle;
    LocalNotifications.addListener("localNotificationActionPerformed", (event) => {
      if (event?.notification?.id !== SHOPPING_NOTIF_ID) return;
      setShowPurchaseSheet(false);
      setView("shopping");
    }).then((h) => { handle = h; }).catch(() => {});
    return () => { if (handle) handle.remove(); };
  }, []);

  // 장바구니를 고치면 알림 목록도 같이 갱신: 지운 재료는 빼고, 이름·양 변경은 반영.
  // 사용자가 알림을 이미 밀어서 닫았다면 다시 띄우지 않고 추적만 멈춘다.
  useEffect(() => {
    if (!ready || !shoppingNotifItems || !shoppingNotifItems.length || !canUseShoppingNotif()) return;
    const byId = new Map(shoppingList.map((i) => [i.id, i]));
    const next = shoppingNotifItems
      .map((item) => byId.get(item.id))
      .filter(Boolean)
      .map((i) => ({ id: i.id, name: i.name, amount: i.amount }));
    const same =
      next.length === shoppingNotifItems.length &&
      next.every((n, k) => n.name === shoppingNotifItems[k].name && n.amount === shoppingNotifItems[k].amount);
    if (same) return;
    // 알림을 고칠 때마다 팝업이 다시 뜨므로, 재료를 연달아 지워도 한 번만 뜨게 "되돌리기" 안내가 끝난 뒤 모아서 고쳐요.
    // 그 전에 앱을 벗어나면(쿠팡으로 이동 등) 바로 고쳐요.
    let done = false;
    const apply = async () => {
      if (done) return;
      done = true;
      const showing = await isShoppingNotifShowing();
      if (!showing || next.length === 0) {
        if (showing) await LocalNotifications.cancel({ notifications: [{ id: SHOPPING_NOTIF_ID }] }).catch(() => {});
        setShoppingNotifItems(null);
        saveShoppingNotifItems(null);
        return;
      }
      try {
        await ensureShoppingNotifSetup();
        await showShoppingNotification(next);
      } catch (e) {}
      setShoppingNotifItems(next);
      saveShoppingNotifItems(next);
    };
    const timer = setTimeout(apply, CART_UNDO_MS + 300);
    const onHide = () => { if (document.visibilityState === "hidden") apply(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [shoppingList, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!cartAddedFlash) return;
    const t = setTimeout(() => setCartAddedFlash(false), 1600);
    return () => clearTimeout(t);
  }, [cartAddedFlash]);
  useEffect(() => {
    if (!shareFlash) return;
    const t = setTimeout(() => setShareFlash(false), 1600);
    return () => clearTimeout(t);
  }, [shareFlash]);

  // 레시피를 사람이 읽기 좋은 텍스트로 정리해요 (카카오톡, 문자 등으로 공유할 때 사용)
  function buildRecipeShareText(recipe, servings) {
    const base = recipe.servings || 2;
    const s = servings || base;
    const scale = s / base;
    const lines = [];
    lines.push(recipe.title);
    lines.push(`(${s}인분 기준)`);
    lines.push("");
    lines.push("[재료]");
    (recipe.ingredients || []).filter((ing) => !ing.isSauce).forEach((ing) => {
      const amt = scaleAmount(ing.amount, scale);
      lines.push(`- ${ing.name}${amt ? ` ${amt}` : ""}`);
    });
    const sauceIngredients = (recipe.ingredients || []).filter((ing) => ing.isSauce);
    if (sauceIngredients.length) {
      lines.push("");
      lines.push("[양념]");
      sauceIngredients.forEach((ing) => {
        const amt = scaleAmount(ing.amount, scale);
        lines.push(`- ${ing.name}${amt ? ` ${amt}` : ""}`);
      });
    }
    if (recipe.steps && recipe.steps.length) {
      lines.push("");
      lines.push("[조리 순서]");
      recipe.steps.forEach((step, idx) => lines.push(`${idx + 1}. ${step}`));
    }
    if (recipe.tips && recipe.tips.trim()) {
      lines.push("");
      lines.push("[조리 팁]");
      lines.push(recipe.tips.trim());
    }
    if (recipe.note && recipe.note.trim()) {
      lines.push("");
      lines.push("[메모]");
      lines.push(recipe.note.trim());
    }
    lines.push("");
    lines.push("Cookmark(쿡마크)에서 보냄");
    return lines.join("\n");
  }

  // 공유 시트(카카오톡, 문자, 메모 등)를 띄우고, 지원하지 않는 환경이면 클립보드로 복사해요
  async function shareRecipeAsText(recipe, servings) {
    const text = buildRecipeShareText(recipe, servings);
    if (navigator.share) {
      try {
        await navigator.share({ title: recipe.title, text });
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return; // 사용자가 공유를 취소함
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      setShareFlash(true);
    } catch (e) {}
  }

  function openPreview(parsed, source, sourceNote, extra = {}) {
    setDraft({ ...parsed, note: extra.note || "", servings: 2, photos: extra.photos || [], id: uid(), source, sourceNote, folder: folders[0] || "할래", createdAt: Date.now() });
    setIsEditingExisting(false);
    setShowAddSheet(false);
    setShowTextBox(false);
    setTextInput("");
    setShowLinkBox(false);
    setLinkInput("");
    setView("preview");
  }

  function openEditExisting(recipe) {
    setDraft({
      ...recipe,
      note: recipe.note || "",
      servings: recipe.servings || 2,
      photos: recipe.photos ? [...recipe.photos] : [],
      ingredients: recipe.ingredients.map((i) => ({ ...i })),
      steps: [...recipe.steps],
      tips: recipe.tips || "",
    });
    setIsEditingExisting(true);
    setLoadError("");
    setView("preview");
  }

  function isBareLink(s) {
    const t = s.trim();
    return /^https?:\/\/\S+$/i.test(t) && !t.includes(" ") && !t.includes("\n");
  }

  // 유튜브 링크에서 영상 ID를 뽑아 공식 썸네일 이미지 주소를 만들어요.
  // (유튜브는 썸네일을 별도 API 없이 이 규칙만으로 바로 볼 수 있어요.)
  function getYoutubeThumbnail(url) {
    const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([\w-]{6,})/);
    return m ? `https://img.youtube.com/vi/${m[1]}/mqdefault.jpg` : null;
  }

  // 유튜브/인스타 링크 하나를 받아 자막·캡션을 가져오고 AI로 레시피를 정리한다.
  // "직접입력하기"(자유 텍스트 안에 링크만 붙여넣은 경우)와
  // "유튜브·인스타 링크"(링크 전용 입력창) 두 곳에서 공용으로 사용.
  async function fetchRecipeFromLink(rawUrl, fallbackLabel) {
    setLoadingMsg("영상 링크에서 스크립트를 가져오는 중...");
    try {
      const res = await fetch("/api/recipe/video-caption", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: rawUrl.trim() }),
      });
      const data = await res.json();
      if (data.error || !data.text) {
        setLoadError(
          data.error ||
            "링크만으로는 내용을 읽을 수 없어요. 영상 아래 설명이나 댓글에 적힌 재료·순서 텍스트를 복사해서 직접입력하기에 붙여넣어주세요."
        );
        setLoading(false);
        return;
      }
      setLoadingMsg("가져온 내용을 레시피로 정리하는 중...");
      const combined = `${data.title ? `제목: ${data.title}\n\n` : ""}${data.text}`;
      const parsed = await callClaude([{ type: "text", text: TEXT_PROMPT(combined) }]);
      // 인스타그램: 서버가 받아 온 썸네일 이미지(thumbnailData)를 압축해서 사진으로 저장해요.
      // (인스타 썸네일 주소는 시간이 지나면 만료돼서 주소만 저장하면 나중에 깨져요.)
      // 유튜브: 썸네일 주소가 바뀌지 않아서 주소를 그대로 써요.
      let thumbnail = getYoutubeThumbnail(rawUrl);
      if (!thumbnail && data.thumbnailData) {
        thumbnail = await compressDataUrl(data.thumbnailData).catch(() => null);
      }
      openPreview(parsed, "manual", (data.title || fallbackLabel).slice(0, 200), {
        note: `원본 링크: ${rawUrl.trim()}`,
        photos: thumbnail ? [thumbnail] : [],
      });
    } catch (e) {
      setLoadError(
        "영상 정보를 가져오는 중 문제가 생겼어요. 영상 아래 설명이나 댓글에 적힌 재료·순서 텍스트를 직접입력하기에 붙여넣어주세요."
      );
    }
    setLoading(false);
  }

  async function handleTextSubmit() {
    if (!textInput.trim()) return;
    setLoadError("");
    setLoading(true);

    if (isBareLink(textInput)) {
      await fetchRecipeFromLink(textInput, textInput);
      return;
    }

    setLoadingMsg("텍스트를 분석해서 레시피로 정리하는 중...");
    try {
      const parsed = await callClaude([{ type: "text", text: TEXT_PROMPT(textInput) }]);
      openPreview(parsed, "manual", textInput.slice(0, 200));
    } catch (e) {
      setLoadError("분석에 실패했어요. 아래에서 직접 채워 넣을 수 있어요.");
      openPreview(emptyDraft(), "manual", textInput.slice(0, 200));
    }
    setLoading(false);
  }

  async function handleLinkSubmit() {
    if (!linkInput.trim()) return;
    if (!isBareLink(linkInput)) {
      setLoadError("올바른 링크 형태가 아니에요. 링크 주소만 붙여넣어주세요.");
      return;
    }
    setLoadError("");
    setLoading(true);
    await fetchRecipeFromLink(linkInput, linkInput);
  }

  async function handlePhotoPick(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    setLoading(true);
    setLoadingMsg(files.length > 1 ? `스크린샷 ${files.length}장 속 글자를 읽는 중...` : "스크린샷 속 글자를 읽는 중...");
    setLoadError("");
    try {
      const imageBlocks = await Promise.all(
        files.map(async (file) => ({
          type: "image",
          source: { type: "base64", media_type: file.type || "image/jpeg", data: await fileToBase64(file) },
        }))
      );
      const parsed = await callClaude([...imageBlocks, { type: "text", text: IMAGE_PROMPT }]);
      openPreview(parsed, "photo", files.length > 1 ? `스크린샷 ${files.length}장에서 가져옴` : "스크린샷에서 가져옴");
    } catch (e) {
      setLoadError("이미지 분석에 실패했어요. 아래에서 직접 채워 넣을 수 있어요.");
      openPreview(emptyDraft(), "photo", "스크린샷에서 가져옴");
    }
    setLoading(false);
  }

  function updateDraft(patch) { setDraft((d) => ({ ...d, ...patch })); }
  const [photoBusy, setPhotoBusy] = useState(false);
  async function handleDraftPhotos(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    setPhotoBusy(true);
    try {
      const compressed = await Promise.all(files.map((f) => compressImage(f)));
      setDraft((d) => ({ ...d, photos: [...(d.photos || []), ...compressed] }));
    } catch (err) {
      setLoadError("사진을 불러오지 못했어요. 다른 사진으로 시도해보세요.");
    }
    setPhotoBusy(false);
  }
  function removeDraftPhoto(idx) {
    setDraft((d) => ({ ...d, photos: d.photos.filter((_, i) => i !== idx) }));
  }
  function makeThumbnail(idx) {
    setDraft((d) => {
      const photos = [...d.photos];
      const [chosen] = photos.splice(idx, 1);
      photos.unshift(chosen);
      return { ...d, photos };
    });
  }
  function updateIngredient(id, patch) {
    setDraft((d) => ({ ...d, ingredients: d.ingredients.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  }
  function addIngredientRow(isSauce = false) {
    setDraft((d) => ({ ...d, ingredients: [...d.ingredients, { id: uid(), name: "", amount: "", isSauce }] }));
  }
  function removeIngredientRow(id) {
    setDraft((d) => ({ ...d, ingredients: d.ingredients.filter((i) => i.id !== id) }));
  }
  function updateStep(idx, val) {
    setDraft((d) => ({ ...d, steps: d.steps.map((s, i) => (i === idx ? val : s)) }));
  }
  function addStepRow() { setDraft((d) => ({ ...d, steps: [...d.steps, ""] })); }
  function removeStepRow(idx) { setDraft((d) => ({ ...d, steps: d.steps.filter((_, i) => i !== idx) })); }

  const reorderSteps = useCallback((from, target) => {
    setDraft((d) => {
      const steps = [...d.steps];
      const [moved] = steps.splice(from, 1);
      steps.splice(target, 0, moved);
      return { ...d, steps };
    });
  }, []);
  const stepDrag = useReorderList(reorderSteps);

  const reorderMainIngredients = useCallback((from, target) => {
    setDraft((d) => {
      const main = d.ingredients.filter((i) => !i.isSauce);
      const sauce = d.ingredients.filter((i) => i.isSauce);
      const [moved] = main.splice(from, 1);
      main.splice(target, 0, moved);
      return { ...d, ingredients: [...main, ...sauce] };
    });
  }, []);
  const mainIngredientDrag = useReorderList(reorderMainIngredients);

  const reorderSauceIngredients = useCallback((from, target) => {
    setDraft((d) => {
      const main = d.ingredients.filter((i) => !i.isSauce);
      const sauce = d.ingredients.filter((i) => i.isSauce);
      const [moved] = sauce.splice(from, 1);
      sauce.splice(target, 0, moved);
      return { ...d, ingredients: [...main, ...sauce] };
    });
  }, []);
  const sauceIngredientDrag = useReorderList(reorderSauceIngredients);

  const reorderFoldersCb = useCallback((from, to) => {
    setFolders((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, []);
  const folderDrag = useReorderList(reorderFoldersCb);

  const reorderCategoriesCb = useCallback((from, to) => {
    setCategories((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, []);
  const categoryDrag = useReorderList(reorderCategoriesCb);

  function saveDraft() {
    if (!draft.title.trim()) return;
    if (!isEditingExisting && !canAddRecipe()) return;
    const clean = {
      ...draft,
      ingredients: draft.ingredients.filter((i) => i.name.trim()),
      steps: draft.steps.filter((s) => s.trim()),
    };
    if (isEditingExisting) {
      setRecipes((prev) => prev.map((r) => (r.id === clean.id ? clean : r)));
    } else {
      setRecipes((prev) => [clean, ...prev]);
    }
    if (!folders.includes(clean.folder)) setFolders((prev) => [...prev, clean.folder]);
    if (!categories.includes(clean.category)) setCategories((prev) => [...prev, clean.category]);
    const wasEditing = isEditingExisting;
    setDraft(null);
    setIsEditingExisting(false);
    if (wasEditing) {
      setSelectedId(clean.id);
      setView("detail");
    } else {
      setActiveFolder("전체");
      setActiveCategory("전체");
      setSearch("");
      setView("home");
    }
  }

  function deleteRecipe(id) {
    setRecipes((prev) => prev.filter((r) => r.id !== id));
    // 레시피를 지우면 그 레시피에서 나눈 쿠키 대화 기록도 같이 지워요
    const chatKey = chatStorageKey("recipe", id);
    if (chatKey) appStorage.delete(chatKey, false).catch(() => {});
    setView("home");
  }

  function addFolder() {
    const name = newFolderName.trim();
    if (!name) return;
    if (!folders.includes(name)) setFolders((prev) => [...prev, name]);
    setNewFolderName("");
    setNewFolderOpen(false);
  }

  function performDeleteFolder(name) {
    const remainingFolders = folders.filter((f) => f !== name);
    const fallback = remainingFolders[0] || "할래";
    setFolders(remainingFolders.length ? remainingFolders : ["할래"]);
    setRecipes((prev) => prev.map((r) => (r.folder === name ? { ...r, folder: fallback } : r)));
    if (activeFolder === name) setActiveFolder("전체");
    setConfirmDeleteFolder(null);
  }

  function addCategoryFilter() {
    const name = newCategoryName.trim();
    if (!name) return;
    if (!categories.includes(name)) setCategories((prev) => [...prev, name]);
    setActiveCategory(name);
    setNewCategoryName("");
    setNewCategoryOpen(false);
  }

  function addCategory() {
    const name = editNewCategoryName.trim();
    if (!name) return;
    if (!categories.includes(name)) setCategories((prev) => [...prev, name]);
    if (draft) updateDraft({ category: name });
    setEditNewCategoryName("");
    setEditCategoryAddOpen(false);
  }

  function addFolderInline() {
    const name = editNewFolderName.trim();
    if (!name) return;
    if (!folders.includes(name)) setFolders((prev) => [...prev, name]);
    if (draft) updateDraft({ folder: name });
    setEditNewFolderName("");
    setEditFolderAddOpen(false);
  }

  function performDeleteCategory(name) {
    const remaining = categories.filter((c) => c !== name);
    const fallback = remaining[0] || "기타";
    setCategories(remaining.length ? remaining : ["기타"]);
    setRecipes((prev) => prev.map((r) => (r.category === name ? { ...r, category: fallback } : r)));
    if (activeCategory === name) setActiveCategory("전체");
    setConfirmDeleteCategory(null);
  }

  function moveRecipeToFolder(recipeId, folder) {
    setRecipes((prev) => prev.map((r) => (r.id === recipeId ? { ...r, folder } : r)));
    setShowMoveFolder(false);
  }

  function openDetail(id) {
    setSelectedId(id);
    setCheckedIngredients({});
    const r = recipes.find((rec) => rec.id === id);
    setViewServings((r && r.servings) || 2);
    setRecipes((prev) => prev.map((rec) => (rec.id === id ? { ...rec, viewCount: (rec.viewCount || 0) + 1 } : rec)));
    setView("detail");
    // 다른 레시피로 넘어갈 때 이전 채팅 내용이 섞이지 않도록 화면만 초기화 (저장된 기록은 레시피별로 그대로 남아요)
    chatStorageKeyRef.current = null;
    chatDirtyRef.current = false;
    setShowChatSheet(false);
    setClosingChatSheet(false);
    setChatMessages([]);
    setChatInput("");
  }

  // AI 채팅 횟수는 레시피별이 아니라 앱 전체 하루 기준으로 유저당 문서 1개에 집계해요.
  function chatCountDocRef() {
    return doc(db, "users", user.uid, "data", "aiChatCount");
  }

  // AI 채팅 시트를 열면서, 오늘 남은 질문 횟수를 Firestore에서 불러와요.
  async function openChatSheet(contextType) {
    setChatContextType(contextType);
    setChatGreeting(COOKIE_GREETINGS[Math.floor(Math.random() * COOKIE_GREETINGS.length)]);
    setShowChatSheet(true);
    if (!user) return;

    // 이 레시피(또는 장바구니)에서 예전에 나눈 대화 불러오기
    const key = chatStorageKey(contextType, contextType === "recipe" && selectedRecipe ? selectedRecipe.id : null);
    chatStorageKeyRef.current = key;
    chatDirtyRef.current = false;
    // 키가 없으면(레시피 정보 없음) 불러올 것도 없으니 로딩 표시를 바로 꺼요
    setChatHistoryLoading(!!key);
    if (key) {
      appStorage
        .get(key, false)
        .then((res) => {
          if (chatStorageKeyRef.current !== key) return; // 그 사이 창을 닫았거나 다른 레시피로 바뀜
          let saved = [];
          try {
            saved = res && res.value ? JSON.parse(res.value) : [];
          } catch (e) {
            saved = [];
          }
          if (Array.isArray(saved) && saved.length) {
            // 불러오는 동안 새로 보낸 메시지가 있으면 그 뒤에 이어 붙여요
            setChatMessages((prev) => [...saved, ...prev]);
          }
        })
        .finally(() => {
          if (chatStorageKeyRef.current === key) setChatHistoryLoading(false);
        });
    }

    setChatCountLoading(true);
    try {
      const snap = await getDoc(chatCountDocRef());
      const data = snap.exists() ? snap.data() : null;
      setChatCount(data && data.date === todayKey() ? data.count || 0 : 0);
    } catch (e) {
      setChatCount(0);
    } finally {
      setChatCountLoading(false);
    }
  }

  async function sendChatMessage() {
    const question = chatInput.trim();
    if (!question || chatSending || chatCountLoading || chatHistoryLoading || chatCount >= CHAT_DAILY_LIMIT || !user) return;
    if (chatContextType === "recipe" && !selectedRecipe) return;
    // 답변을 기다리는 동안 창을 닫아도 답변이 이 대화 기록에 남도록, 보낸 시점의 저장 키를 기억해둬요
    const sendKey = chatStorageKeyRef.current;

    const historyForApi = chatMessages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-CHAT_API_HISTORY_LIMIT);
    chatDirtyRef.current = true;
    setChatMessages((prev) => [...prev, { role: "user", content: question }]);
    setChatInput("");

    // 단순 인사말/감사 인사면 AI 호출·하루 횟수 차감 없이 미리 정해둔 문구로 바로 응답
    const smalltalkType = isSimpleGreetingOrThanks(question);
    if (smalltalkType) {
      const pool = smalltalkType === "thanks" ? COOKIE_THANKS_REPLIES : COOKIE_GREETINGS;
      const reply = pool[Math.floor(Math.random() * pool.length)];
      chatDirtyRef.current = true;
      setChatMessages((prev) => [...prev, { role: "assistant", content: reply }]);
      return;
    }

    setChatSending(true);

    try {
      const today = todayKey();
      const countRef = chatCountDocRef();
      const snap = await getDoc(countRef);
      const data = snap.exists() ? snap.data() : null;
      const currentCount = data && data.date === today ? data.count || 0 : 0;

      if (currentCount >= CHAT_DAILY_LIMIT) {
        setChatCount(currentCount);
        setChatMessages((prev) => [...prev, { role: "error", content: "오늘 질문 횟수를 다 쓰셨어요." }]);
        return;
      }

      const payload =
        chatContextType === "cart"
          ? {
              contextType: "cart",
              ingredients: shoppingList.map((item) => [item.name, item.amount].filter(Boolean).join(" ")),
              question,
              history: historyForApi,
            }
          : {
              contextType: "recipe",
              recipeTitle: selectedRecipe.title,
              ingredients: selectedRecipe.ingredients.map((ing) => [ing.name, ing.amount].filter(Boolean).join(" ")),
              steps: selectedRecipe.steps,
              question,
              history: historyForApi,
            };

      const res = await fetch("/api/recipe/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data2 = await res.json();
      if (data2.error) throw new Error(data2.error);

      if (chatStorageKeyRef.current === sendKey) {
        chatDirtyRef.current = true;
        setChatMessages((prev) => [...prev, { role: "assistant", content: data2.answer }]);
      } else if (sendKey) {
        // 그 사이 창을 닫았다면 화면엔 안 붙이고, 저장된 기록에만 답변을 이어 붙여요
        appStorage
          .get(sendKey, false)
          .then((res) => {
            let saved = [];
            try {
              saved = res && res.value ? JSON.parse(res.value) : [];
            } catch (e) {
              saved = [];
            }
            if (!Array.isArray(saved)) saved = [];
            const next = [...saved, { role: "assistant", content: data2.answer }].slice(-CHAT_STORE_LIMIT);
            return appStorage.set(sendKey, JSON.stringify(next), false);
          })
          .catch(() => {});
      }

      const newCount = currentCount + 1;
      await setDoc(countRef, { date: today, count: newCount });
      setChatCount(newCount);
    } catch (e) {
      if (chatStorageKeyRef.current === sendKey) {
        setChatMessages((prev) => [...prev, { role: "error", content: "답변을 가져오지 못했어요. 잠시 후 다시 시도해주세요." }]);
      }
    } finally {
      setChatSending(false);
    }
  }

  function addCheckedToShoppingList(recipe) {
    const baseServings = recipe.servings || 2;
    const scale = viewServings / baseServings;
    const ids = Object.keys(checkedIngredients).filter((k) => checkedIngredients[k]);
    const toAdd = recipe.ingredients.filter((i) => ids.includes(i.id));
    if (!toAdd.length) return;
    setShoppingList((prev) => {
      const list = prev.map((item) => ({ ...item, recipeTitles: item.recipeTitles ? [...item.recipeTitles] : [item.recipeTitle].filter(Boolean) }));
      toAdd.forEach((ing) => {
        const normName = ing.name.trim();
        const scaledAmount = scaleAmount(ing.amount, scale);
        const idx = list.findIndex((item) => !item.checked && item.name.trim().toLowerCase() === normName.toLowerCase());
        if (idx >= 0) {
          list[idx] = {
            ...list[idx],
            amount: mergeAmount(list[idx].amount, scaledAmount),
            recipeTitles: list[idx].recipeTitles.includes(recipe.title)
              ? list[idx].recipeTitles
              : [...list[idx].recipeTitles, recipe.title],
          };
        } else {
          list.push({ id: uid(), name: normName, amount: scaledAmount, checked: false, recipeTitles: [recipe.title] });
        }
      });
      return list;
    });
    setCartAddedFlash(true);
  }

  function addManualCartItem() {
    const name = manualItemName.trim();
    if (!name) return;
    setShoppingList((prev) => [
      { id: uid(), name, amount: manualItemAmount.trim(), checked: false, recipeTitles: [] },
      ...prev,
    ]);
    setManualItemName("");
    setManualItemAmount("");
    setCartAddedName(name);
    if (cartAddInputRef.current) cartAddInputRef.current.focus(); // 이어서 여러 개 넣을 수 있게
  }

  // 지우기(X 하나 / 선택 삭제 / 전체삭제) — 잘못 눌렀을 때 몇 초 안에 되돌릴 수 있어요.
  function removeShoppingItems(items) {
    const ids = new Set(items.map((i) => i.id));
    const removed = shoppingList.map((item, index) => ({ item, index })).filter(({ item }) => ids.has(item.id));
    if (!removed.length) return;
    const undo = {
      removed,
      selectedIds: notifSelectedIds.filter((id) => ids.has(id)),
      prevNotifItems: (shoppingNotifItems || []).some((n) => ids.has(n.id)) ? shoppingNotifItems : null,
    };
    setShoppingList((prev) => prev.filter((i) => !ids.has(i.id)));
    setNotifSelectedIds((prev) => prev.filter((id) => !ids.has(id)));
    showCartToast({ text: removed.length === 1 ? `${removed[0].item.name} 지웠어요` : `재료 ${removed.length}개 지웠어요`, undo }, CART_UNDO_MS);
  }
  function undoRemoveShoppingItems() {
    const undo = cartToast && cartToast.undo;
    if (!undo) return;
    clearTimeout(cartToastTimerRef.current);
    setCartToastVisible(false);
    setShoppingList((prev) => {
      const next = [...prev];
      // 앞자리부터 차례로 끼워 넣으면 원래 순서로 돌아와요.
      undo.removed.forEach(({ item, index }) => {
        if (!next.some((i) => i.id === item.id)) next.splice(Math.min(index, next.length), 0, item);
      });
      return next;
    });
    if (undo.selectedIds.length) setNotifSelectedIds((prev) => [...new Set([...prev, ...undo.selectedIds])]);
    // 알림에서 이미 빠졌다면(알림이 아직 떠 있을 때만) 다시 넣어요.
    const removedIds = new Set(undo.removed.map(({ item }) => item.id));
    const pinned = new Set((shoppingNotifItems || []).map((n) => n.id));
    if (undo.prevNotifItems && pinned.size && undo.prevNotifItems.some((n) => removedIds.has(n.id) && !pinned.has(n.id))) {
      pinShoppingNotif(undo.prevNotifItems.filter((n) => pinned.has(n.id) || removedIds.has(n.id)));
    }
  }

  // 장바구니의 "알림에 띄우기" — 고른 재료가 있으면 그것만, 없으면 전부.
  async function pinCartToNotif() {
    const selected = shoppingList.filter((i) => notifSelectedIds.includes(i.id));
    const items = (selected.length ? selected : shoppingList).map((i) => ({ id: i.id, name: i.name, amount: i.amount }));
    if (!items.length) return;
    const ok = await pinShoppingNotif(items);
    if (!ok) return;
    let guideSeen = true;
    try {
      guideSeen = !!window.localStorage.getItem(SHOPPING_NOTIF_GUIDE_KEY);
      window.localStorage.setItem(SHOPPING_NOTIF_GUIDE_KEY, "1");
    } catch (e) {}
    if (guideSeen) showCartToast({ text: `알림창에 ${items.length}개를 띄웠어요` }, 2500);
    else setShowNotifGuide(true);
  }

  // 같은 이름(공백 무시, 대소문자 무시)의 항목을 하나로 합쳐요.
  function mergeDuplicateShoppingItems() {
    setShoppingList((prev) => {
      const merged = [];
      prev.forEach((item) => {
        const idx = merged.findIndex(
          (m) => !!m.checked === !!item.checked && m.name.trim().toLowerCase() === item.name.trim().toLowerCase()
        );
        if (idx >= 0) {
          merged[idx] = {
            ...merged[idx],
            amount: mergeAmount(merged[idx].amount, item.amount),
            recipeTitles: Array.from(new Set([...(merged[idx].recipeTitles || []), ...(item.recipeTitles || [])])),
          };
        } else {
          merged.push({ ...item });
        }
      });
      return merged;
    });
  }

  const notifSelectedCount = shoppingList.filter((i) => notifSelectedIds.includes(i.id)).length;

  const selectedRecipe = recipes.find((r) => r.id === selectedId);
  const checkedIngredientCount = selectedRecipe
    ? (selectedRecipe.ingredients || []).filter((ing) => checkedIngredients[ing.id]).length
    : 0;

  // 재료 구매 시트를 연다.
  function openPurchaseSheet(items) {
    setPurchaseSheetItems(items);
    setShowPurchaseSheet(true);
  }

  // 레시피에서도 체크한 재료가 있으면 그것만, 없으면 전부.
  function openIngredientPurchase() {
    if (!selectedRecipe) return;
    const checked = selectedRecipe.ingredients.filter((ing) => checkedIngredients[ing.id]);
    openPurchaseSheet(
      (checked.length ? checked : selectedRecipe.ingredients).map((ing) => ({
        id: ing.id,
        name: ing.name,
        amount: scaleAmount(ing.amount, viewServings / (selectedRecipe.servings || 2)),
      }))
    );
  }

  // 장바구니에서 체크한 재료가 있으면 그것만, 없으면 전부.
  function openCartPurchase() {
    const selected = shoppingList.filter((i) => notifSelectedIds.includes(i.id));
    openPurchaseSheet((selected.length ? selected : shoppingList).map((i) => ({ id: i.id, name: i.name, amount: i.amount })));
  }

  // 알림 권한 확인 → 알림창에 목록 고정. 성공하면 true.
  async function pinShoppingNotif(items) {
    setShoppingNotifError("");
    try {
      let perm = await LocalNotifications.checkPermissions();
      if (perm.display !== "granted") perm = await LocalNotifications.requestPermissions();
      if (perm.display !== "granted") {
        setShoppingNotifError("알림 권한이 꺼져 있어요. 휴대폰 설정 > 애플리케이션 > 쿡마크 > 알림에서 켜 주세요.");
        return false;
      }
      await ensureShoppingNotifSetup();
      await showShoppingNotification(items);
      setShoppingNotifItems(items);
      saveShoppingNotifItems(items);
      return true;
    } catch (e) {
      setShoppingNotifError("알림을 띄우지 못했어요. 잠시 후 다시 시도해 주세요.");
      return false;
    }
  }

  const visibleRecipes = recipes.filter((r) => {
    const matchesFolder = activeFolder === "전체" || r.folder === activeFolder;
    const matchesCategory = activeCategory === "전체" || r.category === activeCategory;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      r.title.toLowerCase().includes(q) ||
      (r.ingredients || []).some((i) => i.name.toLowerCase().includes(q));
    return matchesFolder && matchesCategory && matchesSearch;
  });

  const searchQuery = search.trim().toLowerCase();
  const searchResults = searchQuery
    ? recipes.filter(
        (r) =>
          r.title.toLowerCase().includes(searchQuery) ||
          (r.ingredients || []).some((i) => i.name.toLowerCase().includes(searchQuery))
      )
    : [];
  const topViewedRecipes = [...recipes]
    .filter((r) => r.viewCount > 0)
    .sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))
    .slice(0, 5);

  // ---- 로그인 확인 중 ----
  if (user === undefined) {
    return (
      <div
        style={{
          minHeight: "100vh",
          backgroundColor: C.ink,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Loader2 className="animate-spin" color={C.ember} size={32} />
      </div>
    );
  }

  // ---- 로그인 안 되어 있으면 로그인 화면 ----
  if (!user) {
    return <LoginScreen />;
  }

  return (
    <div
      ref={rootRef}
      style={{ backgroundColor: C.ink, minHeight: "100vh", color: C.paper, fontFamily: "'Gowun Dodum', sans-serif" }}
      className="w-full ck-shell mx-auto relative flex flex-col overflow-x-hidden"
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Gowun+Dodum&family=IBM+Plex+Mono:wght@500;600&display=swap');
        html, body, #root { background-color: ${C.ink}; margin: 0; min-height: 100%; overflow-x: hidden; }
        ::-webkit-scrollbar { display: none; }
        * { -ms-overflow-style: none; scrollbar-width: none; }
        input, textarea { outline: none; }
        @keyframes sheetBackdropIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes sheetSlideUpIn { from { transform: translateY(100%); } to { transform: translateY(0); } }
        @keyframes sheetBackdropOut { from { opacity: 1; } to { opacity: 0; } }
        @keyframes sheetSlideUpOut { from { transform: translateY(0); } to { transform: translateY(100%); } }
        .sheet-backdrop { animation: sheetBackdropIn 0.25s ease-out; }
        .sheet-content { animation: sheetSlideUpIn 0.28s cubic-bezier(0.16, 1, 0.3, 1); }
        .sheet-backdrop-out { animation: sheetBackdropOut 0.26s ease-in forwards; }
        .sheet-content-out { animation: sheetSlideUpOut 0.26s cubic-bezier(0.32, 0, 0.67, 0) forwards; }
        @keyframes onboardScreenIn { from { opacity: 0; transform: translateY(28px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes onboardScreenOut { from { opacity: 1; transform: translateY(0); } to { opacity: 0; transform: translateY(28px); } }
        .onboard-screen-in { animation: onboardScreenIn 0.34s cubic-bezier(0.16, 1, 0.3, 1); }
        .onboard-screen-out { animation: onboardScreenOut 0.28s cubic-bezier(0.32, 0, 0.67, 0) forwards; }
        @keyframes onboardStepIn { from { opacity: 0; transform: translateX(26px); } to { opacity: 1; transform: translateX(0); } }
        .onboard-step-in { animation: onboardStepIn 0.3s cubic-bezier(0.22, 0.61, 0.36, 1); }
        @keyframes onboardStepBackIn { from { opacity: 0; transform: translateX(-26px); } to { opacity: 1; transform: translateX(0); } }
        .onboard-step-back-in { animation: onboardStepBackIn 0.3s cubic-bezier(0.22, 0.61, 0.36, 1); }
        @keyframes coachBubbleIn { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes coachBubbleOut { from { opacity: 1; transform: translateY(0); } to { opacity: 0; transform: translateY(10px); } }
        .coach-bubble-in { animation: coachBubbleIn 0.3s cubic-bezier(0.16, 1, 0.3, 1); }
        .coach-bubble-out { animation: coachBubbleOut 0.22s ease-in forwards; }
        @keyframes coachRingIn { from { opacity: 0; transform: scale(0.85); } to { opacity: 1; transform: scale(1); } }
        .coach-ring-in { animation: coachRingIn 0.3s cubic-bezier(0.16, 1, 0.3, 1); }
        @keyframes pageFadeSlideIn { from { opacity: 1; transform: translateX(100%); } to { opacity: 1; transform: translateX(0); } }
        .page-enter { animation: pageFadeSlideIn 0.38s cubic-bezier(0.22, 0.61, 0.36, 1); }
        @keyframes newFeatureGlow {
          0%, 100% { box-shadow: 0 0 0 0 ${C.ember}66; }
          50% { box-shadow: 0 0 0 5px ${C.ember}00; }
        }
        .new-feature-glow { animation: newFeatureGlow 1.8s ease-out infinite; }
      `}</style>

      {/* ---------- HOME ---------- */}
      {view === "home" && (
        <div className="page-enter flex flex-col flex-1 pb-32">
          <div className="px-5 pt-6 pb-2 flex items-start justify-between">
            <div>
              <div className="flex items-center gap-2">
                <img src={COOKMARK_LOGO} alt="쿡마크 로고" style={{ width: 40, height: 40, borderRadius: 10 }} />
                <h1 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 30, fontWeight: 800, color: C.paper }}>Cookmark</h1>
              </div>
              <p className="flex items-center gap-1.5" style={{ color: C.muted, fontSize: 15, marginTop: 2, whiteSpace: "nowrap" }}>
                <span>
                  {recipes.length}개의 레시피를 모아뒀어요{" "}
                  <span style={{ opacity: 0.75, fontSize: 13 }}>({recipes.length}/{MAX_RECIPES})</span>
                </span>
                {recipes.length >= RECIPE_LIMIT_WARN_AT && (
                  <button
                    onClick={openRecipeLimit}
                    aria-label="레시피 저장 한도 안내"
                    className="flex items-center justify-center shrink-0"
                    style={{ width: 20, height: 20, borderRadius: "50%", border: "2px solid #D93025", color: "#D93025", fontSize: 13, fontWeight: 800, lineHeight: 1 }}
                  >
                    !
                  </button>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2 mt-1 shrink-0">
              <button
                ref={featureBtnRef}
                onClick={() => setView("features")}
                className="flex items-center gap-1 px-2 py-1.5 rounded-full"
                style={{ backgroundColor: "#FFFFFF", border: `1px solid ${C.line}`, color: C.turmeric }}
              >
                <Lightbulb size={13} />
                <span style={{ fontSize: 12, fontWeight: 700 }}>기능 제안</span>
              </button>
            </div>
          </div>

          <div className="px-5 py-2 flex items-center gap-2 min-w-0">
            <button
              ref={homeSearchBtnRef}
              onClick={() => setView("search")}
              className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2 rounded-xl text-left"
              style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}
            >
              <Search size={16} color={C.muted} />
              <span className="flex-1 min-w-0 text-sm truncate" style={{ color: C.muted }}>이름이나 재료로 찾기 (예: 대파)</span>
            </button>
            <div className="flex items-center gap-0.5 shrink-0 rounded-full p-0.5" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
              <button
                onClick={() => setCardLayout("list")}
                className="w-8 h-8 rounded-full flex items-center justify-center"
                style={{ backgroundColor: cardLayout === "list" ? C.ember : "transparent", color: cardLayout === "list" ? C.paper : C.muted }}
                aria-label="리스트형 보기"
              >
                <List size={15} />
              </button>
              <button
                onClick={() => setCardLayout("grid")}
                className="w-8 h-8 rounded-full flex items-center justify-center"
                style={{ backgroundColor: cardLayout === "grid" ? C.ember : "transparent", color: cardLayout === "grid" ? C.paper : C.muted }}
                aria-label="그리드형 보기"
              >
                <LayoutGrid size={15} />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 px-5 py-3 overflow-x-auto min-w-0">
            <Chip active={activeFolder === "전체"} onClick={() => setActiveFolder("전체")}>전체</Chip>
            {folders.map((f) => (
              <Chip key={f} active={activeFolder === f} onClick={() => setActiveFolder(f)}>{f}</Chip>
            ))}
            {!newFolderOpen ? (
              <Chip onClick={() => setNewFolderOpen(true)} style={{ backgroundColor: "transparent" }}>
                <span className="flex items-center gap-1"><FolderPlus size={14} /> 폴더</span>
              </Chip>
            ) : (
              <div className="flex items-center gap-1 shrink-0">
                <input
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addFolder()}
                  placeholder="폴더 이름"
                  className="px-2 py-1 rounded-full text-sm w-24"
                  style={{ backgroundColor: C.raised, color: C.paper, border: `1px solid ${C.line}` }}
                />
                <button onClick={addFolder} style={{ color: C.scallion }}><Check size={18} /></button>
                <button onClick={() => setNewFolderOpen(false)} style={{ color: C.muted }}><X size={18} /></button>
              </div>
            )}
            <button
              onClick={() => setShowFolderManage(true)}
              className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center"
              style={{ backgroundColor: C.raised, color: C.muted }}
              aria-label="폴더 관리"
            >
              <Settings2 size={14} />
            </button>
          </div>

          <div className="flex items-center gap-2 px-5 pb-3 overflow-x-auto min-w-0">
            <Chip active={activeCategory === "전체"} onClick={() => setActiveCategory("전체")} style={{ fontSize: 13, padding: "4px 10px" }}>
              카테고리 전체
            </Chip>
            {categories.map((c) => (
              <Chip key={c} active={activeCategory === c} onClick={() => setActiveCategory(c)} style={{ fontSize: 13, padding: "4px 10px" }}>
                {c}
              </Chip>
            ))}
            {!newCategoryOpen ? (
              <Chip onClick={() => setNewCategoryOpen(true)} style={{ backgroundColor: "transparent", fontSize: 13, padding: "4px 10px" }}>
                <span className="flex items-center gap-1"><Plus size={13} /> 카테고리</span>
              </Chip>
            ) : (
              <div className="flex items-center gap-1 shrink-0">
                <input
                  autoFocus
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addCategoryFilter()}
                  placeholder="카테고리 이름"
                  className="px-2 py-1 rounded-full text-sm w-24"
                  style={{ backgroundColor: C.raised, color: C.paper, border: `1px solid ${C.line}` }}
                />
                <button onClick={addCategoryFilter} style={{ color: C.scallion }}><Check size={18} /></button>
                <button onClick={() => setNewCategoryOpen(false)} style={{ color: C.muted }}><X size={18} /></button>
              </div>
            )}
            <button
              onClick={() => setShowCategoryManage(true)}
              className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center"
              style={{ backgroundColor: C.raised, color: C.muted }}
              aria-label="카테고리 관리"
            >
              <Settings2 size={13} />
            </button>
          </div>

          <div className={cardLayout === "grid" ? "px-5 grid grid-cols-2 min-[600px]:grid-cols-3 min-[800px]:grid-cols-4 gap-3 mt-2" : "px-5 flex flex-col gap-3 mt-2 min-[600px]:grid min-[600px]:grid-cols-2"}>
            {visibleRecipes.length === 0 && (
              <div className="text-center py-16 col-span-full" style={{ color: C.muted }}>
                <div style={{ fontSize: 36 }}>🗒️</div>
                <p className="mt-3 text-sm leading-relaxed">
                  아직 저장된 레시피가 없어요.<br />+ 버튼을 눌러 첫 레시피를 담아보세요.
                </p>
              </div>
            )}
            {cardLayout === "list"
              ? visibleRecipes.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => openDetail(r.id)}
                    className="flex items-center rounded-3xl text-left overflow-hidden"
                    style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}
                  >
                    <div
                      className="w-20 h-[100px] flex items-center justify-center shrink-0 overflow-hidden"
                      style={{ backgroundColor: C.raised }}
                    >
                      {r.photos && r.photos[0] ? (
                        <RecipePhoto src={r.photos[0]} alt={r.title} className="w-full h-full object-cover" />
                      ) : (
                        <ChefHat size={28} color={C.muted} />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 py-4 pl-4 pr-4">
                      <div className="font-bold text-base truncate" style={{ color: C.paper }}>{r.title}</div>
                      <div className="flex items-center gap-2 mt-2">
                        <span
                          className="text-sm px-2.5 py-1 rounded-full"
                          style={{ backgroundColor: C.emberSoft, color: C.ember, fontWeight: 700 }}
                        >
                          {r.folder}
                        </span>
                        {r.category ? (
                          <span
                            className="text-sm px-2.5 py-1 rounded-full"
                            style={{ backgroundColor: C.raised, color: C.muted, fontWeight: 700 }}
                          >
                            {r.category}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                ))
              : visibleRecipes.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => openDetail(r.id)}
                    className="rounded-2xl text-left overflow-hidden"
                    style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}
                  >
                    <div
                      className="w-full aspect-[4/5] flex items-center justify-center overflow-hidden"
                      style={{ backgroundColor: C.raised }}
                    >
                      {r.photos && r.photos[0] ? (
                        <RecipePhoto src={r.photos[0]} alt={r.title} className="w-full h-full object-cover" />
                      ) : (
                        <ChefHat size={26} color={C.muted} />
                      )}
                    </div>
                    <div className="p-2.5">
                      <div className="font-bold text-sm truncate" style={{ color: C.paper }}>{r.title}</div>
                      <div className="flex items-center gap-1.5 mt-1.5">
                        <span
                          className="inline-block text-xs px-2 py-0.5 rounded-full"
                          style={{ backgroundColor: C.emberSoft, color: C.ember, fontWeight: 700 }}
                        >
                          {r.folder}
                        </span>
                        {r.category ? (
                          <span
                            className="inline-block text-xs px-2 py-0.5 rounded-full"
                            style={{ backgroundColor: C.raised, color: C.muted, fontWeight: 700 }}
                          >
                            {r.category}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                ))}
          </div>
        </div>
      )}

      {/* ---------- PREVIEW / EDIT ---------- */}
      {view === "preview" && draft && (
        <div className="page-enter ck-page flex flex-col flex-1 pb-32">
          <div className="flex items-center gap-3 px-4 py-4">
            <button onClick={requestLeaveEdit}>
              <X size={22} color={C.paper} />
            </button>
            <span className="font-bold" style={{ color: C.paper }}>
              {isEditingExisting ? "레시피 수정하기" : "레시피 확인하기"}
            </span>
          </div>

          {loadError && (
            <div className="mx-4 mb-3 px-3 py-2 rounded-lg text-sm" style={{ backgroundColor: C.emberSoft, color: C.ember }}>
              {loadError}
            </div>
          )}

          <div className="px-4 flex flex-col gap-5">
            <div>
              <label style={{ color: C.muted, fontSize: 14 }}>요리 이름</label>
              <input
                value={draft.title}
                onChange={(e) => updateDraft({ title: e.target.value })}
                placeholder="예: 류수영 불양념치킨"
                className="w-full mt-1 px-3 py-3 rounded-xl text-lg font-bold"
                style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${C.line}` }}
              />
            </div>

            <div>
              <label style={{ color: C.muted, fontSize: 14 }}>메모</label>
              <textarea
                value={draft.note}
                onChange={(e) => updateDraft({ note: e.target.value })}
                rows={3}
                placeholder={"예) 시어머니 스타일 제육볶음\n영상 링크: https://instagram.com/reel/..."}
                className="w-full mt-1 px-3 py-2 rounded-xl text-sm"
                style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${C.line}` }}
              />
              <p style={{ color: C.muted, fontSize: 13, marginTop: 2 }}>
                여기 적은 링크는 상세 화면에서 눌러서 바로 열 수 있어요
              </p>
            </div>

            <div>
              <label style={{ color: C.muted, fontSize: 14 }}>완성 사진</label>
              <p style={{ color: C.muted, fontSize: 13, marginTop: 2 }}>
                여러 장 올릴 수 있어요. 맨 앞 사진이 목록 썸네일로 쓰여요.
              </p>
              <div className="flex gap-2 mt-2 overflow-x-auto pb-1 min-w-0">
                {(draft.photos || []).map((p, idx) => (
                  <div key={idx} className="relative shrink-0" style={{ width: 96, height: 96 }}>
                    <RecipePhoto
                      src={p}
                      alt={`사진 ${idx + 1}`}
                      className="w-full h-full object-cover rounded-xl"
                      style={{ border: idx === 0 ? `2px solid ${C.ember}` : `1px solid ${C.line}` }}
                    />
                    {idx === 0 && (
                      <span
                        className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-full font-bold"
                        style={{ backgroundColor: C.ember, color: C.ink, fontSize: 12 }}
                      >
                        대표
                      </span>
                    )}
                    {idx !== 0 && (
                      <button
                        onClick={() => makeThumbnail(idx)}
                        className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-full"
                        style={{ backgroundColor: "#000000aa", color: C.paper, fontSize: 12 }}
                      >
                        대표로
                      </button>
                    )}
                    <button
                      onClick={() => removeDraftPhoto(idx)}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full flex items-center justify-center"
                      style={{ backgroundColor: "#000000aa" }}
                    >
                      <X size={11} color="#fff" />
                    </button>
                  </div>
                ))}

                <label
                  htmlFor="dish-photo-upload"
                  className="shrink-0 flex flex-col items-center justify-center gap-1 rounded-xl cursor-pointer"
                  style={{ width: 96, height: 96, backgroundColor: C.card, border: `1px dashed ${C.line}`, color: C.muted }}
                >
                  <Camera size={20} />
                  <span style={{ fontSize: 13 }}>{photoBusy ? "불러오는 중" : "사진 추가"}</span>
                </label>
                <input
                  id="dish-photo-upload"
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handleDraftPhotos}
                />
              </div>
            </div>

            <div>
              <label style={{ color: C.muted, fontSize: 14 }}>카테고리</label>
              <div className="flex gap-2 mt-1 overflow-x-auto min-w-0">
                {categories.map((c) => (
                  <Chip key={c} active={draft.category === c} onClick={() => updateDraft({ category: c })}>
                    {c}
                  </Chip>
                ))}
                {!editCategoryAddOpen ? (
                  <Chip onClick={() => setEditCategoryAddOpen(true)} style={{ backgroundColor: "transparent" }}>
                    <span className="flex items-center gap-1"><Plus size={14} /> 추가</span>
                  </Chip>
                ) : (
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      autoFocus
                      value={editNewCategoryName}
                      onChange={(e) => setEditNewCategoryName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && addCategory()}
                      placeholder="카테고리 이름"
                      className="px-2 py-1 rounded-full text-sm w-24"
                      style={{ backgroundColor: C.raised, color: C.paper, border: `1px solid ${C.line}` }}
                    />
                    <button onClick={addCategory} style={{ color: C.scallion }}><Check size={18} /></button>
                    <button onClick={() => setEditCategoryAddOpen(false)} style={{ color: C.muted }}><X size={18} /></button>
                  </div>
                )}
              </div>
            </div>

            <div>
              <label style={{ color: C.muted, fontSize: 14 }}>폴더</label>
              <div className="flex gap-2 mt-1 overflow-x-auto min-w-0">
                {folders.map((f) => (
                  <Chip key={f} active={draft.folder === f} onClick={() => updateDraft({ folder: f })}>{f}</Chip>
                ))}
                {!editFolderAddOpen ? (
                  <Chip onClick={() => setEditFolderAddOpen(true)} style={{ backgroundColor: "transparent" }}>
                    <span className="flex items-center gap-1"><Plus size={14} /> 추가</span>
                  </Chip>
                ) : (
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      autoFocus
                      value={editNewFolderName}
                      onChange={(e) => setEditNewFolderName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && addFolderInline()}
                      placeholder="폴더 이름"
                      className="px-2 py-1 rounded-full text-sm w-24"
                      style={{ backgroundColor: C.raised, color: C.paper, border: `1px solid ${C.line}` }}
                    />
                    <button onClick={addFolderInline} style={{ color: C.scallion }}><Check size={18} /></button>
                    <button onClick={() => setEditFolderAddOpen(false)} style={{ color: C.muted }}><X size={18} /></button>
                  </div>
                )}
              </div>
            </div>

            <div>
              <label style={{ color: C.muted, fontSize: 14 }}>몇 인분 기준인가요?</label>
              <div className="flex items-center gap-3 mt-1">
                <button
                  onClick={() => updateDraft({ servings: Math.max(1, (draft.servings || 2) - 1) })}
                  className="w-9 h-9 rounded-full flex items-center justify-center font-bold"
                  style={{ backgroundColor: C.raised, color: C.paper }}
                >
                  −
                </button>
                <span style={{ color: C.paper, fontWeight: 700, minWidth: 56, textAlign: "center" }}>
                  {draft.servings || 2}인분
                </span>
                <button
                  onClick={() => updateDraft({ servings: (draft.servings || 2) + 1 })}
                  className="w-9 h-9 rounded-full flex items-center justify-center font-bold"
                  style={{ backgroundColor: C.raised, color: C.paper }}
                >
                  +
                </button>
              </div>
              <p style={{ color: C.muted, fontSize: 13, marginTop: 4 }}>
                재료 양이 이 기준으로 저장돼요. 상세화면에서 인분수를 바꾸면 자동으로 계산돼요.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label style={{ color: C.muted, fontSize: 14 }}>재료</label>
                <button onClick={() => addIngredientRow(false)} style={{ color: C.turmeric, fontSize: 15 }} className="flex items-center gap-1">
                  <Plus size={14} /> 재료 추가
                </button>
              </div>
              <p style={{ color: C.muted, fontSize: 13, marginTop: 2 }}>≡ 손잡이를 꾹 눌러서 위아래로 끌면 순서를 바꿀 수 있어요</p>
              <div className="mt-2 rounded-xl p-3" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                {draft.ingredients.filter((ing) => !ing.isSauce).map((ing, idx) => (
                  <div
                    key={ing.id}
                    ref={(el) => (mainIngredientDrag.itemRefs.current[idx] = el)}
                    className="flex items-center gap-2 py-1.5"
                    style={{
                      borderBottom: `1px dashed ${C.line}`,
                      backgroundColor: mainIngredientDrag.dragActiveIndex === idx ? C.raised : "transparent",
                      transform: mainIngredientDrag.dragActiveIndex === idx ? `translateY(${mainIngredientDrag.dragOffsetY}px) scale(1.02)` : "translateY(0)",
                      transition: mainIngredientDrag.dragActiveIndex === idx ? "none" : "transform 150ms ease",
                      zIndex: mainIngredientDrag.dragActiveIndex === idx ? 10 : 1,
                      position: "relative",
                      boxShadow: mainIngredientDrag.dragActiveIndex === idx ? "0 6px 16px #00000066" : "none",
                    }}
                  >
                    <button
                      onPointerDown={(e) => mainIngredientDrag.handleDragStart(e, idx)}
                      onTouchStart={(e) => mainIngredientDrag.handleDragStart(e, idx)}
                      className="shrink-0 touch-none cursor-grab active:cursor-grabbing"
                      style={{ color: C.muted, padding: "2px" }}
                    >
                      <GripVertical size={16} />
                    </button>
                    <input
                      value={ing.name}
                      onChange={(e) => updateIngredient(ing.id, { name: e.target.value })}
                      placeholder="재료명"
                      className="flex-1 min-w-0 bg-transparent text-sm"
                      style={{ color: C.paper }}
                    />
                    <input
                      value={ing.amount}
                      onChange={(e) => updateIngredient(ing.id, { amount: e.target.value })}
                      placeholder="양"
                      className="w-20 shrink-0 bg-transparent text-sm text-right"
                      style={{ color: C.turmeric, fontFamily: "'IBM Plex Mono', monospace" }}
                    />
                    <button
                      onClick={() => updateIngredient(ing.id, { isSauce: true })}
                      title="양념으로 이동"
                      style={{ color: C.muted, padding: "2px" }}
                    >
                      <ArrowLeftRight size={14} />
                    </button>
                    <button onClick={() => removeIngredientRow(ing.id)} style={{ color: C.muted }}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label style={{ color: C.muted, fontSize: 14 }}>양념</label>
                <button onClick={() => addIngredientRow(true)} style={{ color: C.turmeric, fontSize: 15 }} className="flex items-center gap-1">
                  <Plus size={14} /> 양념 추가
                </button>
              </div>
              <p style={{ color: C.muted, fontSize: 13, marginTop: 2 }}>≡ 손잡이를 꾹 눌러서 위아래로 끌면 순서를 바꿀 수 있어요</p>
              <div className="mt-2 rounded-xl p-3" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                {draft.ingredients.filter((ing) => ing.isSauce).length === 0 && (
                  <p style={{ color: C.muted, fontSize: 13 }}>양념이 없으면 비워두세요.</p>
                )}
                {draft.ingredients.filter((ing) => ing.isSauce).map((ing, idx) => (
                  <div
                    key={ing.id}
                    ref={(el) => (sauceIngredientDrag.itemRefs.current[idx] = el)}
                    className="flex items-center gap-2 py-1.5"
                    style={{
                      borderBottom: `1px dashed ${C.line}`,
                      backgroundColor: sauceIngredientDrag.dragActiveIndex === idx ? C.raised : "transparent",
                      transform: sauceIngredientDrag.dragActiveIndex === idx ? `translateY(${sauceIngredientDrag.dragOffsetY}px) scale(1.02)` : "translateY(0)",
                      transition: sauceIngredientDrag.dragActiveIndex === idx ? "none" : "transform 150ms ease",
                      zIndex: sauceIngredientDrag.dragActiveIndex === idx ? 10 : 1,
                      position: "relative",
                      boxShadow: sauceIngredientDrag.dragActiveIndex === idx ? "0 6px 16px #00000066" : "none",
                    }}
                  >
                    <button
                      onPointerDown={(e) => sauceIngredientDrag.handleDragStart(e, idx)}
                      onTouchStart={(e) => sauceIngredientDrag.handleDragStart(e, idx)}
                      className="shrink-0 touch-none cursor-grab active:cursor-grabbing"
                      style={{ color: C.muted, padding: "2px" }}
                    >
                      <GripVertical size={16} />
                    </button>
                    <input
                      value={ing.name}
                      onChange={(e) => updateIngredient(ing.id, { name: e.target.value })}
                      placeholder="재료명"
                      className="flex-1 min-w-0 bg-transparent text-sm"
                      style={{ color: C.paper }}
                    />
                    <input
                      value={ing.amount}
                      onChange={(e) => updateIngredient(ing.id, { amount: e.target.value })}
                      placeholder="양"
                      className="w-20 shrink-0 bg-transparent text-sm text-right"
                      style={{ color: C.turmeric, fontFamily: "'IBM Plex Mono', monospace" }}
                    />
                    <button
                      onClick={() => updateIngredient(ing.id, { isSauce: false })}
                      title="메인 재료로 이동"
                      style={{ color: C.muted, padding: "2px" }}
                    >
                      <ArrowLeftRight size={14} />
                    </button>
                    <button onClick={() => removeIngredientRow(ing.id)} style={{ color: C.muted }}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label style={{ color: C.muted, fontSize: 14 }}>조리 순서</label>
                <button onClick={addStepRow} style={{ color: C.turmeric, fontSize: 15 }} className="flex items-center gap-1">
                  <Plus size={14} /> 순서 추가
                </button>
              </div>
              <p style={{ color: C.muted, fontSize: 13, marginTop: 2 }}>≡ 손잡이를 꾹 눌러서 위아래로 끌면 순서를 바꿀 수 있어요</p>
              <div className="flex flex-col gap-2 mt-2">
                {draft.steps.map((s, idx) => (
                  <div
                    key={idx}
                    ref={(el) => (stepDrag.itemRefs.current[idx] = el)}
                    className="flex items-start gap-2 rounded-lg"
                    style={{
                      transform: stepDrag.dragActiveIndex === idx ? `translateY(${stepDrag.dragOffsetY}px) scale(1.02)` : "translateY(0)",
                      transition: stepDrag.dragActiveIndex === idx ? "none" : "transform 150ms ease",
                      zIndex: stepDrag.dragActiveIndex === idx ? 10 : 1,
                      position: "relative",
                      boxShadow: stepDrag.dragActiveIndex === idx ? "0 6px 16px #00000066" : "none",
                    }}
                  >
                    <button
                      onPointerDown={(e) => stepDrag.handleDragStart(e, idx)}
                      onTouchStart={(e) => stepDrag.handleDragStart(e, idx)}
                      className="mt-1 shrink-0 touch-none cursor-grab active:cursor-grabbing"
                      style={{ color: C.muted, padding: "4px 2px" }}
                    >
                      <GripVertical size={16} />
                    </button>
                    <div
                      className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-1 text-xs font-bold"
                      style={{ backgroundColor: C.ember, color: C.ink, fontFamily: "'Gowun Dodum', sans-serif" }}
                    >
                      {idx + 1}
                    </div>
                    <textarea
                      value={s}
                      onChange={(e) => updateStep(idx, e.target.value)}
                      rows={2}
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg text-sm"
                      style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${C.line}` }}
                    />
                    <button onClick={() => removeStepRow(idx)} style={{ color: C.muted }} className="mt-1">
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <label style={{ color: C.muted, fontSize: 14 }}>조리 팁</label>
              <textarea
                value={draft.tips}
                onChange={(e) => updateDraft({ tips: e.target.value })}
                rows={3}
                placeholder={"예) 매운맛을 원하면 고춧가루를 추가하세요\n(tip1, 팁 등으로 표시된 내용은 자동으로 여기 모여요)"}
                className="w-full mt-1 px-3 py-2 rounded-xl text-sm"
                style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${C.line}` }}
              />
            </div>

            <button
              onClick={saveDraft}
              disabled={!draft.title.trim()}
              className="w-full py-3.5 rounded-xl font-bold mt-2 mb-6"
              style={{ backgroundColor: draft.title.trim() ? C.ember : C.raised, color: C.paper, opacity: draft.title.trim() ? 1 : 0.6 }}
            >
              {isEditingExisting ? "수정 완료" : "레시피 서랍에 담기"}
            </button>
          </div>
        </div>
      )}

      {/* ---------- DETAIL ---------- */}
      {view === "detail" && selectedRecipe && (
        <div className="page-enter ck-page flex flex-col flex-1 pb-32">
          <div className="flex items-center justify-between px-4 py-4">
            <button onClick={() => setView("home")}><ChevronLeft size={24} color={C.paper} /></button>
            <div className="flex items-center gap-4">
              {shareFlash && (
                <span style={{ color: C.scallion, fontSize: 12, fontWeight: 700 }}>복사됨 ✓</span>
              )}
              <button
                onClick={() => shareRecipeAsText(selectedRecipe, viewServings)}
                className="flex items-center gap-1 text-sm"
                style={{ color: C.muted, fontWeight: 700 }}
              >
                <Share2 size={16} /> 공유
              </button>
              <button
                onClick={() => openEditExisting(selectedRecipe)}
                className="flex items-center gap-1 text-sm"
                style={{ color: C.turmeric, fontWeight: 700 }}
              >
                <PencilLine size={16} /> 수정하기
              </button>
              <button onClick={() => setConfirmDeleteId(selectedRecipe.id)} style={{ color: C.muted }}>
                <Trash2 size={18} />
              </button>
            </div>
          </div>
          <div className="px-5">
            {selectedRecipe.photos && selectedRecipe.photos.length > 0 ? (
              <div className="relative rounded-2xl overflow-hidden">
                <div className="flex gap-2 overflow-x-auto snap-x snap-mandatory min-w-0" style={{ height: 200 }}>
                  {selectedRecipe.photos.map((p, idx) => (
                    <RecipePhoto
                      key={idx}
                      src={p}
                      alt={`${selectedRecipe.title} 사진 ${idx + 1}`}
                      className="w-full h-full object-cover rounded-2xl shrink-0 snap-center"
                    />
                  ))}
                </div>
                {selectedRecipe.photos.length > 1 && (
                  <span
                    className="absolute bottom-2 right-2 text-xs px-2 py-0.5 rounded-full"
                    style={{ backgroundColor: "#000000aa", color: C.paper }}
                  >
                    사진 {selectedRecipe.photos.length}장 · 옆으로 넘겨보기
                  </span>
                )}
                <div
                  className="absolute top-2 left-2 w-9 h-9 rounded-full flex items-center justify-center"
                  style={{ backgroundColor: "#000000aa" }}
                >
                  <ChefHat size={18} color="#fff" />
                </div>
              </div>
            ) : (
              <div style={{ color: C.muted }}><ChefHat size={34} /></div>
            )}
            <h2 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 26, marginTop: 6 }}>{selectedRecipe.title}</h2>
            <button
              onClick={() => setShowMoveFolder(true)}
              className="inline-flex items-center gap-1 mt-2 text-xs px-2 py-1 rounded-full"
              style={{ backgroundColor: C.emberSoft, color: C.ember, fontWeight: 700 }}
            >
              {selectedRecipe.folder} <PencilLine size={11} />
            </button>

            {selectedRecipe.note && selectedRecipe.note.trim() && (
              <div
                className="mt-4 p-3 rounded-xl text-sm leading-relaxed"
                style={{ backgroundColor: C.card, border: `1px solid ${C.line}`, color: C.paper, whiteSpace: "pre-wrap" }}
              >
                {linkify(selectedRecipe.note)}
              </div>
            )}

            <div className="mt-6">
              <div className="flex items-center justify-between">
                <h3 className="font-bold" style={{ color: C.paper }}>재료</h3>
                <div className="flex items-center gap-2">
                  {cartAddedFlash && (
                    <span style={{ color: C.scallion, fontSize: 13, fontWeight: 700 }}>담았어요 ✓</span>
                  )}
                  <button
                    onClick={() => addCheckedToShoppingList(selectedRecipe)}
                    className="flex items-center gap-1 text-sm px-3 py-1.5 rounded-full"
                    style={{ backgroundColor: C.scallion + "22", color: C.scallion, fontWeight: 700 }}
                  >
                    <ShoppingCart size={14} /> 장바구니에 추가
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3 mt-3">
                <span style={{ color: C.muted, fontSize: 14 }}>인분수</span>
                <button
                  onClick={() => setViewServings((v) => Math.max(1, v - 1))}
                  className="w-8 h-8 rounded-full flex items-center justify-center font-bold"
                  style={{ backgroundColor: C.raised, color: C.paper }}
                >
                  −
                </button>
                <span style={{ color: C.paper, fontWeight: 700, minWidth: 48, textAlign: "center" }}>{viewServings}인분</span>
                <button
                  onClick={() => setViewServings((v) => v + 1)}
                  className="w-8 h-8 rounded-full flex items-center justify-center font-bold"
                  style={{ backgroundColor: C.raised, color: C.paper }}
                >
                  +
                </button>
                {viewServings !== (selectedRecipe.servings || 2) && (
                  <button onClick={() => setViewServings(selectedRecipe.servings || 2)} style={{ color: C.turmeric, fontSize: 14 }}>
                    원래대로
                  </button>
                )}
              </div>

              <div className="mt-2 rounded-xl p-3" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                {selectedRecipe.ingredients.filter((ing) => !ing.isSauce).map((ing) => (
                  <label key={ing.id} className="flex items-center gap-2 py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!checkedIngredients[ing.id]}
                      onChange={(e) => setCheckedIngredients((prev) => ({ ...prev, [ing.id]: e.target.checked }))}
                    />
                    <div className="flex-1 min-w-0">
                      <ReceiptRow
                        name={ing.name}
                        amount={scaleAmount(ing.amount, viewServings / (selectedRecipe.servings || 2))}
                      />
                    </div>
                  </label>
                ))}
                {selectedRecipe.ingredients.some((ing) => ing.isSauce) && (
                  <>
                    <p
                      className="text-xs font-bold mt-2 pt-2"
                      style={{ color: C.turmeric, borderTop: `1px dashed ${C.line}` }}
                    >
                      양념
                    </p>
                    {selectedRecipe.ingredients.filter((ing) => ing.isSauce).map((ing) => (
                      <label key={ing.id} className="flex items-center gap-2 py-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!!checkedIngredients[ing.id]}
                          onChange={(e) => setCheckedIngredients((prev) => ({ ...prev, [ing.id]: e.target.checked }))}
                        />
                        <div className="flex-1 min-w-0">
                          <ReceiptRow
                            name={ing.name}
                            amount={scaleAmount(ing.amount, viewServings / (selectedRecipe.servings || 2))}
                          />
                        </div>
                      </label>
                    ))}
                  </>
                )}
              </div>
              {/* 쿠팡으로 이어지는 버튼은 화면에 떠서 내용을 가리지 않게 재료 목록 바로 밑에 둬요. */}
              {selectedRecipe.ingredients.length > 0 && (
                <button
                  onClick={openIngredientPurchase}
                  className="w-full mt-2 py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-1.5"
                  style={{ backgroundColor: C.emberSoft, color: C.ember }}
                >
                  <ShoppingCart size={16} />
                  {checkedIngredientCount > 0 ? `선택한 ${checkedIngredientCount}개 구매하기` : "재료 구매하기"}
                </button>
              )}
            </div>

            <div className="mt-6 mb-10">
              <div className="flex items-center justify-between">
                <h3 className="font-bold" style={{ color: C.paper }}>조리 방법</h3>
                {selectedRecipe.steps.length > 0 && (
                  <button
                    onClick={startCooking}
                    className="flex items-center gap-1 text-sm px-3 py-1.5 rounded-full"
                    style={{ backgroundColor: C.ember, color: C.ink, fontWeight: 700 }}
                  >
                    <ChefHat size={14} /> 요리 시작
                  </button>
                )}
              </div>
              <div className="flex flex-col gap-3 mt-2">
                {selectedRecipe.steps.map((s, idx) => (
                  <div key={idx} className="flex items-start gap-3">
                    <div
                      className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 font-bold"
                      style={{ backgroundColor: C.ember, color: C.ink, fontFamily: "'Gowun Dodum', sans-serif" }}
                    >
                      {idx + 1}
                    </div>
                    <p className="text-sm leading-relaxed pt-0.5" style={{ color: C.paper }}>{s}</p>
                  </div>
                ))}
              </div>
            </div>

            {selectedRecipe.tips && selectedRecipe.tips.trim() && (
              <div className="mb-10">
                <h3 className="font-bold" style={{ color: C.paper }}>조리 팁</h3>
                <div
                  className="mt-2 p-3 rounded-xl text-sm leading-relaxed"
                  style={{ backgroundColor: C.card, border: `1px solid ${C.line}`, color: C.paper, whiteSpace: "pre-wrap" }}
                >
                  {linkify(selectedRecipe.tips)}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------- AI 채팅 플로팅 버튼 (재료 영역 우측 하단, 광고 배너/하단 네비 위) ---------- */}
      {view === "detail" && selectedRecipe && (
        <div className="fixed left-0 right-0 ck-shell mx-auto pointer-events-none z-10" style={{ bottom: FLOATING_BUTTON_BOTTOM }}>
          <div className="flex items-center justify-end gap-2 px-5">
            <CookieAiButton onClick={() => openChatSheet("recipe")} ariaLabel="쿠키에게 물어보기" />
          </div>
        </div>
      )}

      {/* ---------- COOKING MODE ---------- */}
      {view === "cooking" && selectedRecipe && (
        <div className="page-enter ck-cook flex flex-col flex-1" style={{ minHeight: "100%" }}>
          <div className="flex items-center justify-between px-4 py-4">
            <button onClick={exitCooking}><X size={24} color={C.paper} /></button>
            <span className="ck-cook-count" style={{ color: C.muted, fontSize: 15, fontWeight: 700 }}>
              {cookingIndex + 1} / {selectedRecipe.steps.length}
            </span>
          </div>

          <div className="flex-1 flex flex-col justify-center px-6">
            <div
              className="ck-cook-num w-9 h-9 rounded-full flex items-center justify-center font-bold mb-4"
              style={{ backgroundColor: C.ember, color: C.ink, fontFamily: "'Gowun Dodum', sans-serif" }}
            >
              {cookingIndex + 1}
            </div>
            <p className="ck-cook-step" style={{ color: C.paper, fontSize: 24, lineHeight: 1.5, fontWeight: 500 }}>
              {selectedRecipe.steps[cookingIndex]}
            </p>

            {timerSeconds != null && (
              <div className="mt-8 flex flex-col items-center gap-3 p-5 rounded-2xl" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                <span
                  className="ck-cook-timer"
                  style={{ color: timerSeconds === 0 ? C.scallion : C.turmeric, fontSize: 40, fontFamily: "'IBM Plex Mono', monospace", fontWeight: 600 }}
                >
                  {timerSeconds === 0 ? "완료!" : formatTime(timerSeconds)}
                </span>
                <div className="flex items-center gap-3">
                  {!timerRunning ? (
                    <button
                      onClick={startTimer}
                      disabled={timerSeconds === 0}
                      className="w-12 h-12 rounded-full flex items-center justify-center"
                      style={{ backgroundColor: C.ember, color: C.ink, opacity: timerSeconds === 0 ? 0.5 : 1 }}
                    >
                      <Play size={20} />
                    </button>
                  ) : (
                    <button
                      onClick={pauseTimer}
                      className="w-12 h-12 rounded-full flex items-center justify-center"
                      style={{ backgroundColor: C.ember, color: C.ink }}
                    >
                      <Pause size={20} />
                    </button>
                  )}
                  <button
                    onClick={resetTimer}
                    className="w-12 h-12 rounded-full flex items-center justify-center"
                    style={{ backgroundColor: C.raised, color: C.muted }}
                  >
                    <RotateCcw size={18} />
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 px-6 pb-10 pt-4">
            <button
              onClick={() => setCookingIndex((i) => Math.max(0, i - 1))}
              disabled={cookingIndex === 0}
              className="ck-cook-btn flex-1 py-4 rounded-xl font-bold flex items-center justify-center gap-1"
              style={{ backgroundColor: C.raised, color: C.paper, opacity: cookingIndex === 0 ? 0.4 : 1 }}
            >
              <ChevronLeft size={18} /> 이전
            </button>
            {cookingIndex < selectedRecipe.steps.length - 1 ? (
              <button
                onClick={() => setCookingIndex((i) => Math.min(selectedRecipe.steps.length - 1, i + 1))}
                className="ck-cook-btn flex-1 py-4 rounded-xl font-bold flex items-center justify-center gap-1"
                style={{ backgroundColor: C.ember, color: C.ink }}
              >
                다음 <ChevronRight size={18} />
              </button>
            ) : (
              <button
                onClick={exitCooking}
                className="ck-cook-btn flex-1 py-4 rounded-xl font-bold flex items-center justify-center gap-1"
                style={{ backgroundColor: C.scallion, color: C.ink }}
              >
                <Check size={18} /> 완성!
              </button>
            )}
          </div>
        </div>
      )}

      {view === "shopping" && (
        <div className="page-enter ck-page flex flex-col flex-1 pb-32">
          <div className="flex items-center gap-3 px-4 py-4">
            <button onClick={() => setView("home")}><ChevronLeft size={24} color={C.paper} /></button>
            <span className="font-bold" style={{ color: C.paper }}>장바구니</span>
          </div>
          <div className="px-5">
            {shoppingList.length === 0 ? (
              <div className="text-center py-16" style={{ color: C.muted }}>
                <div style={{ fontSize: 36 }}>🧺</div>
                <p className="mt-3 text-sm">레시피에서 재료를 담으면 여기에 모여요.</p>
                <button
                  onClick={() => setShowCartAdd(true)}
                  className="mt-4 px-4 py-2 rounded-xl text-sm inline-flex items-center gap-1"
                  style={{ backgroundColor: C.emberSoft, color: C.ember, fontWeight: 700 }}
                >
                  <Plus size={14} /> 재료 직접 추가
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 mb-2">
                  <div className="flex items-stretch rounded-xl overflow-hidden" style={{ backgroundColor: C.emberSoft, color: C.ember }}>
                    <button onClick={mergeDuplicateShoppingItems} className="pl-3 pr-1 py-2 text-sm" style={{ fontWeight: 700 }}>
                      자동정리
                    </button>
                    <button onClick={() => setShowMergeInfo(true)} aria-label="자동정리 설명 보기" className="pl-1 pr-3 flex items-center">
                      <Info size={16} />
                    </button>
                  </div>
                  <button
                    onClick={() => setView("cartEdit")}
                    className="px-3 py-2 rounded-xl text-sm"
                    style={{ backgroundColor: C.raised, color: C.muted, fontWeight: 700 }}
                  >
                    장바구니수정
                  </button>
                  <button
                    onClick={() => setShowCartAdd(true)}
                    className="px-3 py-2 rounded-xl text-sm flex items-center gap-0.5"
                    style={{ backgroundColor: C.raised, color: C.muted, fontWeight: 700 }}
                  >
                    재료<Plus size={14} strokeWidth={3} />
                  </button>
                </div>
                {canUseShoppingNotif() && (
                  <div className="relative mb-2">
                    <button
                      onClick={pinCartToNotif}
                      className="w-full py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-1.5"
                      style={{ backgroundColor: C.emberSoft, color: C.ember }}
                    >
                      <Bell size={16} />
                      {notifSelectedCount > 0
                        ? `선택한 ${notifSelectedCount}개 알림에 띄우기`
                        : `모두 알림에 띄우기 (${shoppingList.length})`}
                    </button>
                    <button
                      onClick={() => setShowNotifGuide(true)}
                      aria-label="잠금화면에서 보는 방법"
                      className="absolute right-0 top-0 h-full px-4 flex items-center"
                      style={{ color: C.ember }}
                    >
                      <Info size={16} />
                    </button>
                  </div>
                )}
                {shoppingNotifError && (
                  <p style={{ color: "#C0392B", fontSize: 12, marginBottom: 8, lineHeight: 1.5 }}>{shoppingNotifError}</p>
                )}
                <button
                  onClick={openCartPurchase}
                  className="w-full mb-3 py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-1.5"
                  style={{ backgroundColor: C.ember, color: "#FFFFFF" }}
                >
                  <ShoppingCart size={16} />
                  {notifSelectedCount > 0 ? `선택한 ${notifSelectedCount}개 구매하기` : "재료 구매하기"}
                </button>
                <div className="flex items-center justify-between mb-1 pl-3 pr-1">
                  <label className="flex items-center gap-2 py-2 text-sm cursor-pointer" style={{ color: C.paper, fontWeight: 700 }}>
                    <input
                      type="checkbox"
                      style={{ accentColor: C.ember }}
                      checked={notifSelectedCount === shoppingList.length}
                      ref={(el) => { if (el) el.indeterminate = notifSelectedCount > 0 && notifSelectedCount < shoppingList.length; }}
                      onChange={() =>
                        setNotifSelectedIds(notifSelectedCount === shoppingList.length ? [] : shoppingList.map((i) => i.id))
                      }
                    />
                    전체선택
                  </label>
                  <div className="flex items-center">
                    {notifSelectedCount > 0 && notifSelectedCount < shoppingList.length && (
                      <button onClick={() => setNotifSelectedIds([])} className="px-2 py-2 text-sm" style={{ color: C.muted, fontWeight: 700 }}>
                        선택 해제
                      </button>
                    )}
                    <button
                      onClick={() => removeShoppingItems(notifSelectedCount > 0 ? shoppingList.filter((i) => notifSelectedIds.includes(i.id)) : shoppingList)}
                      className="px-2 py-2 text-sm flex items-center gap-1"
                      style={{ color: "#C0392B", fontWeight: 700 }}
                    >
                      <Trash2 size={14} />
                      {notifSelectedCount > 0 && notifSelectedCount < shoppingList.length ? `선택삭제 (${notifSelectedCount})` : "전체삭제"}
                    </button>
                  </div>
                </div>
                <div className="rounded-xl p-3" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                  {shoppingList.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2 py-2"
                      style={{ borderBottom: `1px dashed ${C.line}` }}
                    >
                      <input
                        type="checkbox"
                        aria-label={`${item.name} 선택`}
                        style={{ accentColor: C.ember }}
                        checked={notifSelectedIds.includes(item.id)}
                        onChange={(e) =>
                          setNotifSelectedIds((prev) => (e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id)))
                        }
                      />
                      <div className="flex-1 min-w-0">
                        <ReceiptRow name={item.name} amount={item.amount} />
                        <span style={{ color: C.muted, fontSize: 13 }}>{(item.recipeTitles || []).join(", ")}</span>
                      </div>
                      <button
                        onClick={() => removeShoppingItems([item])}
                        aria-label={`${item.name} 지우기`}
                        style={{ color: C.muted }}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ---------- 장바구니: 재료 추가 시트 ---------- */}
      {(showCartAdd || closingCartAdd) && (
        <div
          className={`${closingCartAdd ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-20`}
          style={{ backgroundColor: "#00000099" }}
          onClick={closeCartAdd}
        >
          <div
            className={`${closingCartAdd ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}` }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>재료 추가</h3>
              <button onClick={closeCartAdd} aria-label="닫기"><X size={22} color={C.muted} /></button>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={cartAddInputRef}
                autoFocus
                value={manualItemName}
                onChange={(e) => setManualItemName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && addManualCartItem()}
                placeholder="재료 이름"
                aria-label="재료 이름"
                className="px-3 py-3 rounded-xl flex-1 min-w-0"
                style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${C.line}` }}
              />
              <input
                value={manualItemAmount}
                onChange={(e) => setManualItemAmount(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && addManualCartItem()}
                placeholder="수량"
                aria-label="수량"
                className="px-3 py-3 rounded-xl w-24 shrink-0"
                style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${C.line}` }}
              />
            </div>
            <p aria-live="polite" style={{ color: C.scallion, fontSize: 13, minHeight: 20, marginTop: 8 }}>
              {cartAddedName ? `${cartAddedName} 담았어요. 이어서 더 넣을 수 있어요.` : ""}
            </p>
            <button
              onClick={addManualCartItem}
              disabled={!manualItemName.trim()}
              className="w-full mt-2 py-3.5 rounded-xl font-bold"
              style={{ backgroundColor: C.ember, color: "#FFFFFF", opacity: manualItemName.trim() ? 1 : 0.5 }}
            >
              장바구니에 담기
            </button>
          </div>
        </div>
      )}

      {/* ---------- 장바구니: 자동정리 설명 시트 ---------- */}
      {(showMergeInfo || closingMergeInfo) && (
        <div
          className={`${closingMergeInfo ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-20`}
          style={{ backgroundColor: "#00000099" }}
          onClick={closeMergeInfo}
        >
          <div
            className={`${closingMergeInfo ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}` }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>자동정리란?</h3>
            <p style={{ color: C.muted, fontSize: 15, marginTop: 8, lineHeight: 1.6 }}>
              여러 레시피에서 담은 같은 재료를 한 줄로 합쳐요.
            </p>
            <div className="rounded-xl px-3 py-2 mt-3" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
              <ReceiptRow name="양파 1개, 양파 2개" amount="→ 3개" />
              <ReceiptRow name="대파 1대, 대파 50g" amount="→ 1대 + 50g" />
            </div>
            <p style={{ color: C.muted, fontSize: 13, marginTop: 8, lineHeight: 1.6 }}>
              이름이 똑같을 때만 합쳐지고, 단위가 다르면 나란히 적어요.
            </p>
            <button onClick={closeMergeInfo} className="w-full py-3 rounded-xl font-bold mt-4" style={{ backgroundColor: C.ember, color: "#FFFFFF" }}>
              확인
            </button>
          </div>
        </div>
      )}

      {/* ---------- 장바구니: 잠금화면에서 장보기 목록 보는 방법 ---------- */}
      {(showNotifGuide || closingNotifGuide) && (
        <div
          className={`${closingNotifGuide ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-20`}
          style={{ backgroundColor: "#00000099" }}
          onClick={closeNotifGuide}
        >
          <div
            className={`${closingNotifGuide ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5 overflow-y-auto`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}`, maxHeight: "90vh", wordBreak: "keep-all" }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>잠금화면에서도 볼 수 있어요</h3>
            <p style={{ color: C.muted, fontSize: 15, marginTop: 8, lineHeight: 1.6 }}>
              잠금을 풀지 않아도 장보기 목록이 이렇게 보여요.
            </p>
            {/* 잠금화면 예시 그림 (실제 캡처 대신 그려서, 어떤 폰에서도 선명하고 수정하기 쉽게) */}
            <div
              role="img"
              aria-label="잠금화면 시계 아래에 쿡마크 장보기 목록 알림이 보이는 예시"
              className="rounded-2xl px-3 pt-3 pb-4 mt-3"
              style={{ backgroundColor: "#17131A" }}
            >
              <div className="flex justify-center"><Lock size={12} color="#FFFFFF" /></div>
              <p className="text-center font-bold" style={{ color: "#FFFFFF", fontSize: 30, lineHeight: 1.2 }}>9:20</p>
              <p className="text-center" style={{ color: "#FFFFFFCC", fontSize: 11 }}>1월 2일 토요일</p>
              <div className="flex items-center gap-2.5 rounded-2xl px-3 py-2.5 mt-3" style={{ backgroundColor: "#3A363D" }}>
                <img src="/icons/cookmark-192.png" alt="" className="w-8 h-8 rounded-lg shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-bold" style={{ color: "#FFFFFF", fontSize: 13 }}>🛒 쿡마크 장보기 (5)</p>
                  <p style={{ color: "#FFFFFFDD", fontSize: 12, lineHeight: 1.45 }}>당근 2개 / 애호박 1개 / 양파 3개 / 두부 1모 / 대파 1대</p>
                </div>
              </div>
            </div>
            <div className="rounded-xl p-4 mt-3" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
              <p className="font-bold" style={{ color: C.paper, fontSize: 15 }}>재료가 안 보이면 폰 설정을 바꿔주세요</p>
              {[
                <>폰의 <b>설정 → 알림 → 앱 알림 → 쿡마크</b>로 들어가요</>,
                <><b>잠긴 상태에서 알림 내용 표시</b>를 눌러요</>,
                <><b>항상 표시</b>를 골라요</>,
              ].map((step, i) => (
                <div key={i} className="flex items-start gap-3 mt-3">
                  <span
                    className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-bold"
                    style={{ backgroundColor: C.ember, color: "#FFFFFF" }}
                  >
                    {i + 1}
                  </span>
                  <p style={{ color: C.paper, fontSize: 15, lineHeight: 1.6 }}>{step}</p>
                </div>
              ))}
            </div>
            <p style={{ color: C.muted, fontSize: 13, marginTop: 8, lineHeight: 1.6 }}>
              갤럭시 기준이에요. 폰에 따라 메뉴 이름이 조금 다를 수 있어요.
            </p>
            <button onClick={closeNotifGuide} className="w-full py-3 rounded-xl font-bold mt-4" style={{ backgroundColor: C.ember, color: "#FFFFFF" }}>
              알겠어요
            </button>
          </div>
        </div>
      )}

      {/* ---------- 장바구니: 삭제 되돌리기 / 알림 안내 ---------- */}
      {view === "shopping" && (
        <div
          aria-live="polite"
          className="fixed left-0 right-0 mx-auto flex items-center gap-3 pl-5 pr-3 py-2.5 rounded-2xl z-10 text-sm"
          style={{
            bottom: FLOATING_BUTTON_BOTTOM + 68, width: "fit-content", maxWidth: "88%",
            backgroundColor: C.ember, color: "#FFFFFF", boxShadow: "0 4px 16px #00000055",
            opacity: cartToastVisible ? 1 : 0,
            transform: cartToastVisible ? "translateY(0)" : "translateY(16px)",
            pointerEvents: cartToastVisible ? "auto" : "none",
            visibility: cartToastVisible ? "visible" : "hidden",
            transition: "opacity 0.25s ease, transform 0.25s ease, visibility 0.25s",
          }}
        >
          <span className="min-w-0 truncate py-1.5 pr-2">{cartToast ? cartToast.text : ""}</span>
          {cartToast && cartToast.undo && (
            <button
              onClick={undoRemoveShoppingItems}
              className="shrink-0 h-9 px-3 rounded-full flex items-center gap-1 font-bold"
              style={{ backgroundColor: "#F3DDBB", color: C.paper }}
            >
              <Undo2 size={15} strokeWidth={2.5} /> 되돌리기
            </button>
          )}
        </div>
      )}

      {/* ---------- AI 채팅 플로팅 버튼 (장바구니 화면) ---------- */}
      {view === "shopping" && (
        <div className="fixed left-0 right-0 ck-shell mx-auto pointer-events-none z-10" style={{ bottom: FLOATING_BUTTON_BOTTOM }}>
          <div className="flex items-center justify-end gap-2 px-5">
            <CookieAiButton onClick={() => openChatSheet("cart")} ariaLabel="쿠키에게 장바구니 재료로 물어보기" />
          </div>
        </div>
      )}

      {/* ---------- 장바구니 수정 페이지 ---------- */}
      {view === "cartEdit" && (
        <div className="page-enter ck-page flex flex-col flex-1 pb-32">
          <div className="flex items-center gap-3 px-4 py-4">
            <button onClick={() => setView("shopping")}><ChevronLeft size={24} color={C.paper} /></button>
            <span className="font-bold" style={{ color: C.paper }}>장바구니 수정</span>
          </div>
          <div className="px-5">
            <div className="flex items-center gap-1 mb-4">
              <input
                value={manualItemName}
                onChange={(e) => setManualItemName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addManualCartItem()}
                placeholder="새 재료 이름"
                className="px-2 py-2 rounded-lg text-sm flex-1 min-w-0"
                style={{ backgroundColor: C.raised, color: C.paper, border: `1px solid ${C.line}` }}
              />
              <input
                value={manualItemAmount}
                onChange={(e) => setManualItemAmount(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addManualCartItem()}
                placeholder="수량"
                className="px-2 py-2 rounded-lg text-sm w-16 shrink-0"
                style={{ backgroundColor: C.raised, color: C.paper, border: `1px solid ${C.line}` }}
              />
              <button
                onClick={addManualCartItem}
                className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center"
                style={{ backgroundColor: C.ember, color: C.ink }}
              >
                <Plus size={18} />
              </button>
            </div>
            {shoppingList.length === 0 ? (
              <div className="text-center py-16" style={{ color: C.muted }}>
                <p className="mt-3 text-sm">담긴 항목이 없어요.</p>
              </div>
            ) : (
              <>
                <p style={{ color: C.muted, fontSize: 12, marginBottom: 8 }}>
                  이름·수량을 바로 수정하거나 삭제할 수 있어요.
                </p>
                <div className="rounded-xl p-3 flex flex-col gap-2" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                  {shoppingList.map((item) => (
                    <div key={item.id} className="flex items-center gap-2 py-1" style={{ borderBottom: `1px dashed ${C.line}` }}>
                      <input
                        value={item.name}
                        onChange={(e) =>
                          setShoppingList((prev) => prev.map((i) => (i.id === item.id ? { ...i, name: e.target.value } : i)))
                        }
                        placeholder="재료 이름"
                        className="px-2 py-1.5 rounded-lg text-sm flex-1 min-w-0"
                        style={{ backgroundColor: C.raised, color: C.paper, border: `1px solid ${C.line}` }}
                      />
                      <input
                        value={item.amount || ""}
                        onChange={(e) =>
                          setShoppingList((prev) => prev.map((i) => (i.id === item.id ? { ...i, amount: e.target.value } : i)))
                        }
                        placeholder="수량"
                        className="px-2 py-1.5 rounded-lg text-sm w-16 shrink-0"
                        style={{ backgroundColor: C.raised, color: C.paper, border: `1px solid ${C.line}` }}
                      />
                      <button onClick={() => setShoppingList((prev) => prev.filter((i) => i.id !== item.id))} style={{ color: C.muted }}>
                        <X size={16} />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  onClick={() => setView("shopping")}
                  className="w-full mt-4 py-3 rounded-xl font-bold flex items-center justify-center gap-1"
                  style={{ backgroundColor: C.ember, color: C.ink }}
                >
                  <Check size={16} /> 장바구니 수정완료
                </button>
              </>
            )}
          </div>
        </div>
      )}


      {/* ---------- FEATURE SUGGESTIONS (공유 데이터) ---------- */}
      {view === "features" && (
        <div className="page-enter ck-page flex flex-col flex-1 pb-10">
          <div className="flex items-center gap-3 px-4 py-4">
            <button onClick={() => setView("home")}><ChevronLeft size={24} color={C.paper} /></button>
            <span className="font-bold" style={{ color: C.paper }}>기능 제안</span>
          </div>

          <div className="px-5">
            <p style={{ color: C.muted, fontSize: 14, lineHeight: 1.5 }}>
              이 링크를 쓰는 모두에게 보이는 공간이에요. 원하는 기능을 적거나, 마음에 드는 제안에 투표해보세요.
            </p>

            <div className="flex gap-2 mt-3">
              <input
                value={newSuggestionText}
                onChange={(e) => setNewSuggestionText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addSuggestion()}
                placeholder="예: 재료로 레시피 검색하기"
                className="flex-1 min-w-0 px-3 py-2.5 rounded-xl text-sm"
                style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${C.line}` }}
              />
              <button
                onClick={addSuggestion}
                disabled={!newSuggestionText.trim()}
                className="px-4 rounded-xl font-bold shrink-0"
                style={{ backgroundColor: C.ember, color: C.ink, opacity: newSuggestionText.trim() ? 1 : 0.5 }}
              >
                제안
              </button>
            </div>

            <div className="flex gap-2 mt-4">
              <Chip active={suggestionSort === "votes"} onClick={() => setSuggestionSort("votes")}>
                <span className="flex items-center gap-1"><Flame size={13} /> 인기</span>
              </Chip>
              <Chip active={suggestionSort === "recent"} onClick={() => setSuggestionSort("recent")}>
                <span className="flex items-center gap-1"><Sparkles size={13} /> 최신</span>
              </Chip>
            </div>

            <div className="flex flex-col gap-2 mt-3">
              {suggestions.length === 0 && (
                <div className="text-center py-16" style={{ color: C.muted }}>
                  <div style={{ fontSize: 36 }}>💡</div>
                  <p className="mt-3 text-sm">아직 제안이 없어요. 첫 제안을 남겨보세요.</p>
                </div>
              )}
              {[...suggestions]
                .sort((a, b) => (suggestionSort === "votes" ? b.votes - a.votes : b.createdAt - a.createdAt))
                .map((s) => {
                  const voted = votedIds.includes(s.id);
                  return (
                    <div
                      key={s.id}
                      className="flex items-center gap-3 p-3 rounded-2xl"
                      style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}
                    >
                      <button
                        onClick={() => toggleVote(s.id)}
                        className="flex flex-col items-center justify-center rounded-xl shrink-0"
                        style={{
                          width: 48,
                          height: 48,
                          backgroundColor: voted ? C.ember : C.raised,
                          color: voted ? C.paper : C.muted,
                        }}
                      >
                        <ArrowBigUp size={18} fill={voted ? "#fff" : "none"} />
                        <span style={{ fontSize: 14, fontWeight: 700 }}>{s.votes}</span>
                      </button>
                      <p className="flex-1 min-w-0 text-sm" style={{ color: C.paper }}>{s.text}</p>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {view === "account" && (
        <div className="page-enter ck-page flex flex-col flex-1 pb-32">
          <div className="flex items-center gap-3 px-4 py-4">
            <button onClick={() => setView("home")}><ChevronLeft size={24} color={C.paper} /></button>
            <span className="font-bold" style={{ color: C.paper }}>계정 정보</span>
          </div>

          <div className="px-5 flex flex-col gap-4">
            <div className="flex items-center gap-3 p-4 rounded-2xl" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
              <div
                className="flex items-center justify-center rounded-full shrink-0"
                style={{ width: 48, height: 48, backgroundColor: C.ember, color: C.ink }}
              >
                <User size={22} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold truncate" style={{ color: C.paper }}>
                  {user?.displayName || "쿡마크 사용자"}
                </p>
                <p className="text-xs truncate" style={{ color: C.muted }}>
                  {user?.email || "이메일 정보 없음"}
                </p>
              </div>
            </div>

            <button
              onClick={handleLogoutClick}
              className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-bold"
              style={{ backgroundColor: "#FFFFFF", border: `1px solid ${C.line}`, color: C.muted }}
            >
              <LogOut size={15} />
              로그아웃
            </button>

            <button
              onClick={openDeleteAccount}
              className="self-center py-1"
              style={{ background: "none", border: "none", color: C.muted, fontSize: 12, textDecoration: "underline" }}
            >
              {user?.isAnonymous ? "데이터 삭제" : "회원 탈퇴"}
            </button>

            <div>
              <p className="text-xs font-bold px-1 mb-2" style={{ color: C.muted }}>고객센터</p>
              <div className="rounded-2xl overflow-hidden" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                <SettingsRow
                  Icon={Mail}
                  title="이메일로 문의하기"
                  subtitle="hello.cookmark@gmail.com"
                  onClick={() => window.open("mailto:hello.cookmark@gmail.com", "_blank")}
                />
                <SettingsRow
                  Icon={Lightbulb}
                  title="기능 제안"
                  subtitle="원하는 기능을 제안하고 투표해보세요"
                  onClick={() => setView("features")}
                  last
                />
              </div>
            </div>

            <div>
              <p className="text-xs font-bold px-1 mb-2" style={{ color: C.muted }}>약관 및 정책</p>
              <div className="rounded-2xl overflow-hidden" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                <SettingsRow
                  Icon={FileText}
                  title="서비스 이용약관"
                  onClick={() => window.open("/terms-of-service.html", "_blank")}
                />
                <SettingsRow
                  Icon={ShieldCheck}
                  title="개인정보처리방침"
                  onClick={() => openInNewTab("https://sungnyeosw.com/privacy/cookmark")}
                  last
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {view === "search" && (
        <div className="page-enter ck-page flex flex-col flex-1 pb-32">
          <div className="flex items-center gap-3 px-4 py-4">
            <button onClick={() => setView("home")}><ChevronLeft size={24} color={C.paper} /></button>
            <span className="font-bold" style={{ color: C.paper }}>검색</span>
          </div>

          <div className="px-5 pb-2">
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
              <Search size={16} color={C.muted} />
              <input
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addRecentSearch(search)}
                placeholder="이름이나 재료로 찾기 (예: 대파)"
                className="bg-transparent flex-1 min-w-0 text-sm"
                style={{ color: C.paper }}
              />
              {search && (
                <button onClick={() => setSearch("")} aria-label="검색어 지우기">
                  <X size={14} color={C.muted} />
                </button>
              )}
            </div>
          </div>

          {searchQuery === "" ? (
            <div className="px-5 flex flex-col gap-6 mt-2">
              {recentSearches.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span style={{ fontSize: 12, fontWeight: 700, color: C.paper }}>최근 검색어</span>
                    <button onClick={clearRecentSearches} style={{ fontSize: 11, color: C.muted }}>전체 삭제</button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {recentSearches.map((term) => (
                      <span
                        key={term}
                        className="flex items-center gap-1 pl-3 pr-2 py-1.5 rounded-full text-xs"
                        style={{ backgroundColor: C.card, border: `1px solid ${C.line}`, color: C.paper }}
                      >
                        <button
                          onClick={() => {
                            setSearch(term);
                            addRecentSearch(term);
                          }}
                          className="truncate max-w-[140px]"
                        >
                          {term}
                        </button>
                        <button onClick={() => removeRecentSearch(term)} aria-label={`${term} 검색어 삭제`}>
                          <X size={11} color={C.muted} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {topViewedRecipes.length > 0 && (
                <div>
                  <span style={{ fontSize: 12, fontWeight: 700, color: C.paper }}>많이 찾는 레시피</span>
                  <div className="flex flex-col gap-2 mt-2">
                    {topViewedRecipes.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => openDetail(r.id)}
                        className="flex items-center gap-3 p-2.5 rounded-xl text-left"
                        style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}
                      >
                        <div
                          className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 overflow-hidden"
                          style={{ backgroundColor: C.raised }}
                        >
                          {r.photos && r.photos[0] ? (
                            <RecipePhoto src={r.photos[0]} alt={r.title} className="w-full h-full object-cover" />
                          ) : (
                            <ChefHat size={16} color={C.muted} />
                          )}
                        </div>
                        <span className="text-sm truncate" style={{ color: C.paper }}>{r.title}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {recentSearches.length === 0 && topViewedRecipes.length === 0 && (
                <div className="text-center py-16" style={{ color: C.muted }}>
                  <p className="text-sm">검색어를 입력해보세요.</p>
                </div>
              )}
            </div>
          ) : (
            <div className="px-5 flex flex-col gap-2 mt-2">
              {searchResults.length === 0 && (
                <div className="text-center py-16" style={{ color: C.muted }}>
                  <p className="text-sm">일치하는 레시피가 없어요.</p>
                </div>
              )}
              {searchResults.map((r) => (
                <button
                  key={r.id}
                  onClick={() => { addRecentSearch(search); openDetail(r.id); }}
                  className="flex items-center gap-3 p-3 rounded-2xl text-left"
                  style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}
                >
                  <div
                    className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 overflow-hidden"
                    style={{ backgroundColor: C.raised }}
                  >
                    {r.photos && r.photos[0] ? (
                      <RecipePhoto src={r.photos[0]} alt={r.title} className="w-full h-full object-cover" />
                    ) : (
                      <ChefHat size={20} color={C.muted} />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold truncate" style={{ color: C.paper }}>{r.title}</div>
                    <span
                      className="text-xs px-2 py-0.5 rounded-full inline-block mt-1"
                      style={{ backgroundColor: C.emberSoft, color: C.ember, fontWeight: 700 }}
                    >
                      {r.folder}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ---------- BOTTOM NAV (+ 광고 배너 자리) ---------- */}
      {(view === "home" || view === "shopping" || view === "detail" || view === "account" || view === "search") && (
        <div className="fixed bottom-0 left-0 right-0 ck-shell mx-auto">
          {/* 광고 배너 자리 - 추후 네이티브 전환 시 AdMob/카카오 애드핏 SDK로 교체 예정 */}
          {SHOW_AD_BANNER && (
            <div
              className="w-full flex items-center justify-center"
              style={{ height: AD_BANNER_HEIGHT, backgroundColor: C.raised, borderTop: `1px dashed ${C.line}` }}
            >
              <span style={{ fontSize: 11, color: C.muted }}>광고 배너 자리</span>
            </div>
          )}
          <div
            className="flex items-center justify-around py-3 px-6"
            style={{ backgroundColor: C.card, borderTop: `1px solid ${C.line}` }}
          >
            <button onClick={() => setView("home")} aria-label="홈" style={{ color: view === "home" ? C.ember : C.muted }}>
              <Home size={22} />
            </button>
            <button
              onClick={() => setView("search")}
              aria-label="검색"
              style={{ color: view === "search" ? C.ember : C.muted }}
            >
              <Search size={22} />
            </button>
            <button
              ref={addBtnRef}
              onClick={() => { if (canAddRecipe()) setShowAddSheet(true); }}
              aria-label="레시피 추가"
              className="w-10 h-10 rounded-full flex items-center justify-center"
              style={{ backgroundColor: C.ember, color: C.ink }}
            >
              <Plus size={20} />
            </button>
            <button onClick={() => setView("account")} aria-label="계정" style={{ color: view === "account" ? C.ember : C.muted }}>
              <User size={22} />
            </button>
            <button ref={cartBtnRef} onClick={() => setView("shopping")} aria-label="장바구니" style={{ color: view === "shopping" ? C.ember : C.muted, position: "relative" }}>
              <div style={{ position: "relative" }}>
                <ShoppingCart size={22} />
                {shoppingList.length > 0 && (
                  <span
                    className="flex items-center justify-center"
                    style={{
                      position: "absolute",
                      top: -6,
                      right: -8,
                      minWidth: 16,
                      height: 16,
                      padding: "0 4px",
                      borderRadius: 999,
                      backgroundColor: C.ember,
                      color: "#fff",
                      fontSize: 10,
                      fontWeight: 700,
                    }}
                  >
                    {shoppingList.length}
                  </span>
                )}
              </div>
            </button>
          </div>
        </div>
      )}

      {/* ---------- ADD SHEET ---------- */}
      {(showAddSheet || closingAddSheet) && (
        <div className={`${closingAddSheet ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-20`} style={{ backgroundColor: "#00000099" }}>
          <div className={`${closingAddSheet ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`} style={{ backgroundColor: C.ink, border: `1px solid ${C.line}` }}>
            <div className="flex items-center justify-between mb-4">
              <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 22 }}>레시피 담기</h3>
              <button onClick={closeAddSheet}><X size={22} color={C.muted} /></button>
            </div>

            <button
              onClick={() => setShowShareFeatureInfo(true)}
              className="new-feature-glow flex items-center gap-1.5 px-3 py-1.5 rounded-full mb-3 text-xs font-bold"
              style={{ backgroundColor: C.emberSoft, color: C.ember }}
            >
              💡 새로운 기능
            </button>

            {!showTextBox && !showLinkBox ? (
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => { setShowLinkBox(true); setLoadError(""); }}
                  className="flex items-center gap-3 p-3 rounded-2xl text-left"
                  style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}
                >
                  <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: "#E0433B" }}>
                    <Link2 size={20} color="#fff" />
                  </div>
                  <div>
                    <div className="font-bold">유튜브·인스타 링크</div>
                    <div style={{ color: C.muted, fontSize: 14 }}>
                      영상이나 게시물 링크를 붙여넣으면 자막·캡션을 자동으로 가져와요
                    </div>
                  </div>
                </button>

                <button
                  onClick={() => { setShowTextBox(true); setLoadError(""); }}
                  className="flex items-center gap-3 p-3 rounded-2xl text-left"
                  style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}
                >
                  <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: "#3B6FE0" }}>
                    <PencilLine size={20} color="#fff" />
                  </div>
                  <div>
                    <div className="font-bold">직접입력하기</div>
                    <div style={{ color: C.muted, fontSize: 14 }}>
                      기억나는 대로, 댓글·캡션 텍스트를 적으면 AI가 재료·순서로 자동 정리해요
                    </div>
                  </div>
                </button>

                <label
                  htmlFor="recipe-photo-upload"
                  className="flex items-center gap-3 p-3 rounded-2xl text-left cursor-pointer"
                  style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}
                >
                  <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: "#D6437E" }}>
                    <Camera size={20} color="#fff" />
                  </div>
                  <div>
                    <div className="font-bold">사진에서 가져오기</div>
                    <div style={{ color: C.muted, fontSize: 14 }}>
                      레시피 스크린샷을 올리면 AI가 읽어서 자동 정리해요 (여러 장 한번에 선택 가능)
                    </div>
                  </div>
                </label>
                <input
                  id="recipe-photo-upload"
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handlePhotoPick}
                />
              </div>
            ) : showLinkBox ? (
              <div className="flex flex-col gap-3">
                <p style={{ color: C.muted, fontSize: 14, lineHeight: 1.5 }}>
                  <b style={{ color: C.turmeric }}>유튜브 영상</b> 또는 <b style={{ color: C.turmeric }}>인스타그램 게시물</b> 링크를
                  붙여넣어주세요. 자막이나 설명글이 있으면 자동으로 가져와서 정리해요.
                </p>
                <input
                  autoFocus
                  type="url"
                  inputMode="url"
                  value={linkInput}
                  onChange={(e) => { setLinkInput(e.target.value); if (loadError) setLoadError(""); }}
                  placeholder="https://youtube.com/... 또는 https://instagram.com/..."
                  className="w-full p-3 rounded-xl text-sm"
                  style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${loadError ? C.ember : C.line}` }}
                />
                {loadError && (
                  <div className="px-3 py-2 rounded-lg text-sm" style={{ backgroundColor: C.emberSoft, color: C.ember }}>
                    {loadError}
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={() => { setShowLinkBox(false); setLinkInput(""); setLoadError(""); }}
                    className="flex-1 py-3 rounded-xl font-bold"
                    style={{ backgroundColor: C.raised, color: C.muted }}
                  >
                    뒤로
                  </button>
                  <button
                    onClick={handleLinkSubmit}
                    disabled={!linkInput.trim()}
                    className="flex-1 py-3 rounded-xl font-bold"
                    style={{ backgroundColor: C.ember, color: C.ink, opacity: linkInput.trim() ? 1 : 0.5 }}
                  >
                    가져오기
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <p style={{ color: C.muted, fontSize: 14, lineHeight: 1.5 }}>
                  기억나는 재료·순서를 편한 순서로 적어도 되고, <b style={{ color: C.turmeric }}>댓글·캡션 텍스트</b>를
                  그대로 붙여넣어도 돼요.
                </p>
                <textarea
                  autoFocus
                  value={textInput}
                  onChange={(e) => { setTextInput(e.target.value); if (loadError) setLoadError(""); }}
                  placeholder={"예)\n닭다리살 700g, 소금 3꼬집, 대파 1개...\n1. 닭다리살을 한입 크기로 썬다\n2. 후라이팬에 구운 뒤 양념을 넣는다..."}
                  rows={7}
                  className="w-full p-3 rounded-xl text-sm"
                  style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${loadError ? C.ember : C.line}` }}
                />
                {loadError && (
                  <div className="px-3 py-2 rounded-lg text-sm" style={{ backgroundColor: C.emberSoft, color: C.ember }}>
                    {loadError}
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={() => { setShowTextBox(false); setLoadError(""); }}
                    className="flex-1 py-3 rounded-xl font-bold"
                    style={{ backgroundColor: C.raised, color: C.muted }}
                  >
                    뒤로
                  </button>
                  <button
                    onClick={handleTextSubmit}
                    disabled={!textInput.trim()}
                    className="flex-1 py-3 rounded-xl font-bold"
                    style={{ backgroundColor: C.ember, color: C.ink, opacity: textInput.trim() ? 1 : 0.5 }}
                  >
                    AI로 정리하기
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------- AI 채팅 시트 ---------- */}
      {(showChatSheet || closingChatSheet) && (
        <div
          className={`${closingChatSheet ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-20`}
          style={{ backgroundColor: "#00000099" }}
          onClick={closeChatSheet}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`${closingChatSheet ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5 flex flex-col`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}`, height: "50vh" }}
          >
            <div className="flex items-center justify-between mb-2">
              <h3 className="flex items-center gap-1.5" style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>
                <Sparkles size={16} color={C.ember} />{" "}
                {chatContextType === "cart" ? "쿠키에게 장바구니 재료로 물어보기" : "쿠키에게 물어보기"}
              </h3>
              <button onClick={closeChatSheet}><X size={22} color={C.muted} /></button>
            </div>

            <span
              className="text-xs px-2 py-1 rounded-full self-start mb-3"
              style={{ backgroundColor: C.emberSoft, color: C.ember, fontWeight: 700 }}
            >
              {chatCountLoading ? "..." : `오늘 ${Math.max(0, CHAT_DAILY_LIMIT - chatCount)}/${CHAT_DAILY_LIMIT}회 남음`}
            </span>

            <div ref={chatScrollRef} className="flex-1 overflow-y-auto flex flex-col gap-2 min-h-0">
              {chatHistoryLoading && chatMessages.length === 0 && (
                <p className="text-center mt-6 flex items-center justify-center gap-1.5" style={{ color: C.muted, fontSize: 13 }}>
                  <Loader2 size={14} className="animate-spin" /> 이전 대화 불러오는 중...
                </p>
              )}
              {!chatHistoryLoading && chatMessages.length === 0 && (
                <>
                  <p className="text-center mt-6" style={{ color: C.muted, fontSize: 13, whiteSpace: "pre-wrap" }}>
                    {chatGreeting}
                  </p>
                  {getChatExampleQuestions(chatContextType, selectedRecipe, shoppingList).map((q, idx) => (
                    <p key={idx} className="text-center" style={{ color: C.muted, fontSize: 13 }}>
                      {q}
                    </p>
                  ))}
                </>
              )}
              {chatMessages.map((m, idx) => (
                <div key={idx} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className="px-3 py-2 rounded-2xl text-sm leading-relaxed"
                    style={{
                      maxWidth: "80%",
                      whiteSpace: "pre-wrap",
                      backgroundColor: m.role === "user" ? C.ember : m.role === "error" ? C.emberSoft : C.card,
                      color: m.role === "user" ? C.ink : m.role === "error" ? C.ember : C.paper,
                      border: m.role === "assistant" ? `1px solid ${C.line}` : "none",
                    }}
                  >
                    {m.content}
                  </div>
                </div>
              ))}
              {chatSending && (
                <div className="flex justify-start">
                  <div
                    className="px-3 py-2 rounded-2xl text-sm flex items-center gap-1.5"
                    style={{ backgroundColor: C.card, border: `1px solid ${C.line}`, color: C.muted }}
                  >
                    <Loader2 size={14} className="animate-spin" /> 생각 중...
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 mt-3 shrink-0">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendChatMessage();
                  }
                }}
                placeholder={
                  chatCount >= CHAT_DAILY_LIMIT
                    ? "오늘 질문 횟수를 다 쓰셨어요"
                    : chatContextType === "cart"
                      ? "담긴 재료로 뭘 만들 수 있는지 물어보세요"
                      : "재료나 조리법을 물어보세요"
                }
                disabled={chatSending || chatCountLoading || chatHistoryLoading || chatCount >= CHAT_DAILY_LIMIT}
                className="flex-1 min-w-0 p-3 rounded-xl text-sm"
                style={{ backgroundColor: C.card, color: C.paper, border: `1px solid ${C.line}` }}
              />
              <button
                onClick={sendChatMessage}
                disabled={!chatInput.trim() || chatSending || chatCountLoading || chatHistoryLoading || chatCount >= CHAT_DAILY_LIMIT}
                className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: C.ember,
                  color: C.ink,
                  opacity: !chatInput.trim() || chatSending || chatCountLoading || chatHistoryLoading || chatCount >= CHAT_DAILY_LIMIT ? 0.5 : 1,
                }}
              >
                <Send size={18} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- 재료 구매 시트 (쿠팡 검색 연결, 장바구니/레시피 상세 공용) ---------- */}
      {(showPurchaseSheet || closingPurchaseSheet) && (
        <div
          className={`${closingPurchaseSheet ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-20`}
          style={{ backgroundColor: "#00000099" }}
          onClick={closePurchaseSheet}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`${closingPurchaseSheet ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5 flex flex-col`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}`, maxHeight: "90vh" }}
          >
            <div className="flex items-center justify-between mb-1">
              <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>재료 구매</h3>
              <button onClick={closePurchaseSheet} aria-label="닫기"><X size={22} color={C.muted} /></button>
            </div>
            {/* 수수료 고지는 목록보다 먼저, 본문보다 눈에 띄게 (쿠팡 파트너스·공정위 안내) */}
            <p
              className="shrink-0 rounded-lg px-2.5 py-1.5 mt-1 mb-2"
              style={{ backgroundColor: C.card, color: C.paper, fontSize: 12, lineHeight: 1.45, wordBreak: "keep-all" }}
            >
              이 화면은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.
            </p>
            <div className="flex-1 overflow-y-auto min-h-0">
              {purchaseSheetItems.map((item) => (
                <div key={item.id} className="flex items-center gap-3 py-2.5" style={{ borderBottom: `1px dashed ${C.line}` }}>
                  <div className="flex-1 min-w-0">
                    <div style={{ color: C.paper, fontFamily: "'Gowun Dodum', sans-serif" }}>{item.name}</div>
                    {item.amount && <div style={{ color: C.muted, fontSize: 13 }}>{item.amount}</div>}
                  </div>
                  <button
                    onClick={() => openCoupangSearch(item.name)}
                    aria-label={`${item.name} 쿠팡에서 사러가기`}
                    className="h-10 px-4 rounded-xl text-sm font-bold shrink-0"
                    style={{ backgroundColor: C.ember, color: "#FFFFFF" }}
                  >
                    사러가기
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ---------- DELETE CONFIRM ---------- */}
      {confirmDeleteId && (
        <div className="fixed inset-0 flex items-center justify-center ck-backdrop z-40 px-6" style={{ backgroundColor: "#000000cc" }}>
          <div className="w-full rounded-2xl p-5" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
            <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>레시피를 삭제할까요?</h3>
            <p style={{ color: C.muted, fontSize: 15, marginTop: 6 }}>삭제하면 다시 되돌릴 수 없어요.</p>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => setConfirmDeleteId(null)}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.raised, color: C.muted }}
              >
                취소
              </button>
              <button
                onClick={() => { deleteRecipe(confirmDeleteId); setConfirmDeleteId(null); }}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.ember, color: C.ink }}
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- MOVE TO FOLDER SHEET ---------- */}
      {showMoveFolder && selectedRecipe && (
        <div className="fixed inset-0 flex items-end justify-center ck-backdrop z-20" style={{ backgroundColor: "#00000099" }}>
          <div className="w-full rounded-t-3xl p-5" style={{ backgroundColor: C.ink, border: `1px solid ${C.line}` }}>
            <div className="flex items-center justify-between mb-4">
              <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 22 }}>폴더 옮기기</h3>
              <button onClick={() => setShowMoveFolder(false)}><X size={22} color={C.muted} /></button>
            </div>
            <div className="flex flex-col gap-2 max-h-80 overflow-y-auto">
              {folders.map((f) => {
                const active = f === selectedRecipe.folder;
                return (
                  <button
                    key={f}
                    onClick={() => moveRecipeToFolder(selectedRecipe.id, f)}
                    className="flex items-center justify-between px-3 py-2.5 rounded-xl text-left"
                    style={{ backgroundColor: active ? C.emberSoft : C.card, border: `1px solid ${active ? C.ember : C.line}` }}
                  >
                    <span style={{ color: C.paper, fontWeight: 700 }}>{f}</span>
                    {active && <Check size={16} color={C.ember} />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ---------- 새로운 기능 안내(공유로 바로 담기) ---------- */}
      {(showShareFeatureInfo || closingShareFeatureInfo) && (
        <div
          className={`${closingShareFeatureInfo ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-30`}
          style={{ backgroundColor: "#00000099" }}
          onClick={closeShareFeatureInfo}
        >
          <div
            className={`${closingShareFeatureInfo ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}` }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20 }}>💡 공유로 바로 담기</h3>
              <button onClick={closeShareFeatureInfo}><X size={22} color={C.muted} /></button>
            </div>
            <p className="text-sm mb-4" style={{ color: C.paper, lineHeight: 1.5 }}>
              유튜브·인스타에서 영상 보다가 공유 버튼을 누르면, 목록에 쿡마크가 떠요.
              쿡마크를 누르면 링크를 복사하지 않아도 바로 레시피 담기 화면으로 넘어가요!
            </p>

            <div className="rounded-2xl p-4 mb-3" style={{ backgroundColor: "#2A2A2A" }}>
              <div className="mb-3" style={{ fontSize: 11, color: "#AAAAAA" }}>공유</div>
              <div className="flex items-center justify-between px-1">
                {["카카오톡", "메시지", "Gmail"].map((label) => (
                  <div key={label} className="flex flex-col items-center gap-1.5" style={{ width: 56 }}>
                    <div className="w-11 h-11 rounded-full" style={{ backgroundColor: "#555555" }} />
                    <span style={{ fontSize: 10, color: "#CCCCCC" }}>{label}</span>
                  </div>
                ))}
                <div className="flex flex-col items-center gap-1.5" style={{ width: 56 }}>
                  <div
                    className="w-11 h-11 rounded-full flex items-center justify-center overflow-hidden"
                    style={{ border: `2px solid ${C.ember}` }}
                  >
                    <img src={COOKMARK_LOGO} alt="쿡마크" className="w-full h-full object-cover" />
                  </div>
                  <span style={{ fontSize: 10, fontWeight: 700, color: C.ember }}>쿡마크</span>
                </div>
              </div>
            </div>

            <p style={{ fontSize: 12, color: C.muted, lineHeight: 1.5 }}>
              * 안드로이드에서만 지원돼요. 아이폰에서는 아직 사용할 수 없어요.<br />
              * 준비되는 대로 알려드릴게요 — 지금은 미리 보기예요.
            </p>
          </div>
        </div>
      )}

      {/* ---------- FOLDER MANAGE SHEET ---------- */}
      {(showFolderManage || closingFolderManage) && (
        <div className={`${closingFolderManage ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-20`} style={{ backgroundColor: "#00000099" }}>
          <div className={`${closingFolderManage ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`} style={{ backgroundColor: C.ink, border: `1px solid ${C.line}` }}>
            <div className="flex items-center justify-between mb-4">
              <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 22 }}>폴더 관리</h3>
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-0.5 rounded-full p-0.5" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                  <button
                    onClick={() => setCardLayout("list")}
                    className="w-8 h-8 rounded-full flex items-center justify-center"
                    style={{ backgroundColor: cardLayout === "list" ? C.ember : "transparent", color: cardLayout === "list" ? C.paper : C.muted }}
                    aria-label="리스트형 보기"
                  >
                    <List size={15} />
                  </button>
                  <button
                    onClick={() => setCardLayout("grid")}
                    className="w-8 h-8 rounded-full flex items-center justify-center"
                    style={{ backgroundColor: cardLayout === "grid" ? C.ember : "transparent", color: cardLayout === "grid" ? C.paper : C.muted }}
                    aria-label="그리드형 보기"
                  >
                    <LayoutGrid size={15} />
                  </button>
                </div>
                <button onClick={closeFolderManage}><X size={22} color={C.muted} /></button>
              </div>
            </div>
            {folders.length === 0 ? (
              <p style={{ color: C.muted, fontSize: 15 }}>아직 만든 폴더가 없어요.</p>
            ) : (
              <>
                <p style={{ color: C.muted, fontSize: 13, marginBottom: 8 }}>≡ 손잡이를 꾹 눌러서 위아래로 끌면 순서를 바꿀 수 있어요</p>
                <div className="flex flex-col gap-2 max-h-80 overflow-y-auto">
                  {folders.map((f, idx) => (
                    <div
                      key={f}
                      ref={(el) => (folderDrag.itemRefs.current[idx] = el)}
                      className="flex items-center gap-2 px-3 py-2.5 rounded-xl"
                      style={{
                        backgroundColor: folderDrag.dragActiveIndex === idx ? C.raised : C.card,
                        border: `1px solid ${C.line}`,
                        transform: folderDrag.dragActiveIndex === idx ? `translateY(${folderDrag.dragOffsetY}px) scale(1.02)` : "translateY(0)",
                        transition: folderDrag.dragActiveIndex === idx ? "none" : "transform 150ms ease",
                        zIndex: folderDrag.dragActiveIndex === idx ? 10 : 1,
                        position: "relative",
                        boxShadow: folderDrag.dragActiveIndex === idx ? "0 6px 16px #00000066" : "none",
                      }}
                    >
                      <button
                        onPointerDown={(e) => folderDrag.handleDragStart(e, idx)}
                        onTouchStart={(e) => folderDrag.handleDragStart(e, idx)}
                        className="shrink-0 touch-none cursor-grab active:cursor-grabbing"
                        style={{ color: C.muted, padding: "2px" }}
                      >
                        <GripVertical size={16} />
                      </button>
                      <span className="flex-1" style={{ color: C.paper, fontWeight: 700 }}>{f}</span>
                      <button onClick={() => setConfirmDeleteFolder(f)} style={{ color: C.muted }}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ---------- CATEGORY MANAGE SHEET ---------- */}
      {(showCategoryManage || closingCategoryManage) && (
        <div className={`${closingCategoryManage ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-20`} style={{ backgroundColor: "#00000099" }}>
          <div className={`${closingCategoryManage ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`} style={{ backgroundColor: C.ink, border: `1px solid ${C.line}` }}>
            <div className="flex items-center justify-between mb-4">
              <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 22 }}>카테고리 관리</h3>
              <button onClick={closeCategoryManage}><X size={22} color={C.muted} /></button>
            </div>
            {categories.length === 0 ? (
              <p style={{ color: C.muted, fontSize: 15 }}>아직 만든 카테고리가 없어요.</p>
            ) : (
              <>
                <p style={{ color: C.muted, fontSize: 13, marginBottom: 8 }}>≡ 손잡이를 꾹 눌러서 위아래로 끌면 순서를 바꿀 수 있어요</p>
                <div className="flex flex-col gap-2 max-h-80 overflow-y-auto">
                  {categories.map((c, idx) => (
                    <div
                      key={c}
                      ref={(el) => (categoryDrag.itemRefs.current[idx] = el)}
                      className="flex items-center gap-2 px-3 py-2.5 rounded-xl"
                      style={{
                        backgroundColor: categoryDrag.dragActiveIndex === idx ? C.raised : C.card,
                        border: `1px solid ${C.line}`,
                        transform: categoryDrag.dragActiveIndex === idx ? `translateY(${categoryDrag.dragOffsetY}px) scale(1.02)` : "translateY(0)",
                        transition: categoryDrag.dragActiveIndex === idx ? "none" : "transform 150ms ease",
                        zIndex: categoryDrag.dragActiveIndex === idx ? 10 : 1,
                        position: "relative",
                        boxShadow: categoryDrag.dragActiveIndex === idx ? "0 6px 16px #00000066" : "none",
                      }}
                    >
                      <button
                        onPointerDown={(e) => categoryDrag.handleDragStart(e, idx)}
                        onTouchStart={(e) => categoryDrag.handleDragStart(e, idx)}
                        className="shrink-0 touch-none cursor-grab active:cursor-grabbing"
                        style={{ color: C.muted, padding: "2px" }}
                      >
                        <GripVertical size={16} />
                      </button>
                      <span className="flex-1" style={{ color: C.paper, fontWeight: 700 }}>{c}</span>
                      <button onClick={() => setConfirmDeleteCategory(c)} style={{ color: C.muted }}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ---------- CATEGORY DELETE CONFIRM ---------- */}
      {confirmDeleteCategory && (
        <div className="fixed inset-0 flex items-center justify-center ck-backdrop z-40 px-6" style={{ backgroundColor: "#000000cc" }}>
          <div className="w-full rounded-2xl p-5" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
            <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>
              "{confirmDeleteCategory}" 카테고리를 삭제할까요?
            </h3>
            <p style={{ color: C.muted, fontSize: 15, marginTop: 6 }}>
              이 카테고리의 레시피는 사라지지 않고 다른 카테고리로 옮겨져요.
            </p>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => setConfirmDeleteCategory(null)}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.raised, color: C.muted }}
              >
                취소
              </button>
              <button
                onClick={() => performDeleteCategory(confirmDeleteCategory)}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.ember, color: C.ink }}
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- FOLDER DELETE CONFIRM ---------- */}
      {confirmDeleteFolder && (
        <div className="fixed inset-0 flex items-center justify-center ck-backdrop z-40 px-6" style={{ backgroundColor: "#000000cc" }}>
          <div className="w-full rounded-2xl p-5" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
            <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>
              "{confirmDeleteFolder}" 폴더를 삭제할까요?
            </h3>
            <p style={{ color: C.muted, fontSize: 15, marginTop: 6 }}>
              이 폴더의 레시피는 사라지지 않고 다른 폴더로 옮겨져요.
            </p>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => setConfirmDeleteFolder(null)}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.raised, color: C.muted }}
              >
                취소
              </button>
              <button
                onClick={() => performDeleteFolder(confirmDeleteFolder)}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.ember, color: C.ink }}
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- 게스트 계정 로그아웃 확인 시트 ---------- */}
      {showGuestLogoutConfirm && (
        <div
          className={`${closingGuestLogoutConfirm ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-40`}
          style={{ backgroundColor: "#00000099" }}
        >
          <div
            className={`${closingGuestLogoutConfirm ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}` }}
          >
            <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>
              게스트 계정에서 로그아웃할까요?
            </h3>
            <p style={{ color: C.muted, fontSize: 15, marginTop: 6, lineHeight: 1.6 }}>
              게스트 계정에서 로그아웃하면 저장된 레시피가 모두 사라져요.
              삭제/재설치와 마찬가지로 복구할 수 없어요.
            </p>

            {guestLinkError && (
              <div style={{ fontSize: 13, color: "#C0392B", marginTop: 12, lineHeight: 1.5 }}>
                {guestLinkError}
              </div>
            )}

            <div className="flex flex-col gap-2 mt-5">
              <button
                onClick={handleLinkGoogleAndLogout}
                disabled={guestLinkLoading}
                className="py-3 rounded-xl font-bold"
                style={{
                  backgroundColor: C.ember,
                  color: C.ink,
                  opacity: guestLinkLoading ? 0.7 : 1,
                  cursor: guestLinkLoading ? "default" : "pointer",
                }}
              >
                {guestLinkLoading ? "연결하는 중..." : "구글 계정에 연결하고 로그아웃하기"}
              </button>
              <button
                onClick={closeGuestLogoutConfirm}
                disabled={guestLinkLoading}
                className="py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.raised, color: C.muted }}
              >
                취소
              </button>
              <button
                onClick={handleContinueGuestLogout}
                disabled={guestLinkLoading}
                className="py-2"
                style={{ background: "none", border: "none", color: C.muted, fontSize: 13 }}
              >
                계속하기
                <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
                  (데이터를 포기하고 로그아웃)
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- 일반 계정 로그아웃 확인 시트 ---------- */}
      {showLogoutConfirm && (
        <div
          className={`${closingLogoutConfirm ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-40`}
          style={{ backgroundColor: "#00000099" }}
          onClick={closeLogoutConfirm}
        >
          <div
            className={`${closingLogoutConfirm ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}`, wordBreak: "keep-all", overflowWrap: "break-word" }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>
              로그아웃할까요?
            </h3>
            <p style={{ color: C.muted, fontSize: 15, marginTop: 6, lineHeight: 1.6, whiteSpace: "pre-line" }}>
              {"저장한 레시피는 그대로 남아 있어요.\n같은 계정으로 다시 로그인하면 볼 수 있어요."}
            </p>
            <div className="flex gap-2 mt-5">
              <button
                onClick={closeLogoutConfirm}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.raised, color: C.muted }}
              >
                취소
              </button>
              <button
                onClick={handleConfirmLogout}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.ember, color: C.ink }}
              >
                로그아웃
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- 회원 탈퇴 / 게스트 데이터 삭제 확인 시트 ---------- */}
      {showDeleteAccount && (
        <div
          className={`${closingDeleteAccount ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-40`}
          style={{ backgroundColor: "#00000099" }}
          onClick={closeDeleteAccount}
        >
          <div
            className={`${closingDeleteAccount ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}`, wordBreak: "keep-all", overflowWrap: "break-word" }}
            onClick={(e) => e.stopPropagation()}
          >
            {deleteAccountStatus === "done" ? (
              <div className="flex flex-col items-center gap-2 py-6">
                <Check size={28} color={C.ember} />
                <p style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 18, color: C.paper }}>
                  {user?.isAnonymous ? "데이터가 삭제됐어요" : "탈퇴가 완료됐어요"}
                </p>
                <p style={{ fontSize: 13, color: C.muted }}>그동안 쿡마크를 써 주셔서 고마워요.</p>
              </div>
            ) : (
              <>
                <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>
                  {user?.isAnonymous ? "게스트 데이터를 삭제할까요?" : "쿡마크에서 탈퇴할까요?"}
                </h3>
                <p style={{ color: C.muted, fontSize: 15, marginTop: 6, lineHeight: 1.6, whiteSpace: "pre-line" }}>
                  {"저장한 레시피와 사진, 폴더, 장보기 목록,\n검색 기록, 쿠키 대화가 모두 삭제되고\n"}
                  {user?.isAnonymous ? "게스트 계정도 사라져요." : "계정 정보도 함께 삭제돼요."}
                  {"\n삭제한 데이터는 복구할 수 없어요."}
                </p>
                <p style={{ color: C.muted, fontSize: 12, marginTop: 8, lineHeight: 1.5 }}>
                  기능 제안 게시판에 남긴 글은 작성자 정보 없이 남아 있어요.
                </p>

                {deleteAccountError && (
                  <div style={{ fontSize: 13, color: "#C0392B", marginTop: 12, lineHeight: 1.5 }}>
                    {deleteAccountError}
                  </div>
                )}

                <div className="flex gap-2 mt-5">
                  <button
                    onClick={closeDeleteAccount}
                    disabled={deleteAccountStatus === "deleting"}
                    className="flex-1 py-3 rounded-xl font-bold"
                    style={{ backgroundColor: C.raised, color: C.muted }}
                  >
                    취소
                  </button>
                  <button
                    onClick={handleDeleteAccount}
                    disabled={deleteAccountStatus === "deleting"}
                    className="flex-1 py-3 rounded-xl font-bold flex items-center justify-center gap-2"
                    style={{
                      backgroundColor: "#C0392B",
                      color: "#FFFFFF",
                      opacity: deleteAccountStatus === "deleting" ? 0.7 : 1,
                      cursor: deleteAccountStatus === "deleting" ? "default" : "pointer",
                    }}
                  >
                    {deleteAccountStatus === "deleting" && <Loader2 size={16} className="animate-spin" />}
                    {deleteAccountStatus === "deleting"
                      ? "삭제 중..."
                      : user?.isAnonymous ? "삭제하기" : "탈퇴하기"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ---------- 레시피 작성/수정 나가기 확인 ---------- */}
      {showLeaveEditConfirm && (
        <div className="fixed inset-0 flex items-center justify-center ck-backdrop z-40 px-6" style={{ backgroundColor: "#000000cc" }}>
          <div className="w-full rounded-2xl p-5" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
            <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>
              수정이 완료되지 않았어요
            </h3>
            <p style={{ color: C.muted, fontSize: 15, marginTop: 6 }}>
              지금 나가면 작성 중인 내용이 저장되지 않아요.
            </p>
            <div className="flex gap-2 mt-5">
              <button
                onClick={cancelLeaveEdit}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.ember, color: C.ink }}
              >
                이어서 수정하기
              </button>
              <button
                onClick={confirmLeaveEdit}
                className="flex-1 py-3 rounded-xl font-bold"
                style={{ backgroundColor: C.raised, color: C.muted }}
              >
                그냥 나가기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- LOADING OVERLAY ---------- */}
      {loading && (
        <div className="fixed inset-0 flex flex-col items-center justify-center ck-backdrop z-30" style={{ backgroundColor: "#000000cc" }}>
          <Loader2 size={32} className="animate-spin" color={C.turmeric} />
          <p className="mt-3 text-sm" style={{ color: C.ink }}>{loadingMsg}</p>
        </div>
      )}

      {/* ---------- 저장 실패 알림 ---------- */}
      {saveError && (
        <div
          className="fixed left-1/2 -translate-x-1/2 px-5 py-3 rounded-2xl z-40 text-sm font-bold"
          style={{
            bottom: 100,
            backgroundColor: "#C0392B",
            color: "#FFFFFF",
            boxShadow: "0 4px 16px #00000055",
            whiteSpace: "nowrap",
            animation: `${closingSaveError ? "coachBubbleOut" : "coachBubbleIn"} 0.28s ease-out forwards`,
          }}
          role="alert"
        >
          저장하지 못했어요. 인터넷 연결을 확인해 주세요.
        </div>
      )}

      {/* ---------- 레시피 저장 한도 안내 시트 ---------- */}
      {showRecipeLimit && (
        <div
          className={`${closingRecipeLimit ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 flex items-end justify-center ck-backdrop z-40`}
          style={{ backgroundColor: "#00000099" }}
          onClick={closeRecipeLimit}
        >
          <div
            className={`${closingRecipeLimit ? "sheet-content-out" : "sheet-content"} w-full rounded-t-3xl p-5`}
            style={{ backgroundColor: C.ink, border: `1px solid ${C.line}` }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 20, color: C.paper }}>
              레시피는 {MAX_RECIPES}개까지 저장할 수 있어요
            </h3>
            <p style={{ color: C.muted, fontSize: 15, marginTop: 6, lineHeight: 1.6 }}>
              {recipes.length >= MAX_RECIPES
                ? `지금 ${recipes.length}개를 저장해서 더 이상 저장할 수 없어요. 안 쓰는 레시피를 지우면 새 레시피를 담을 수 있어요.`
                : `지금 ${recipes.length}개를 저장했어요. ${MAX_RECIPES - recipes.length}개를 더 저장하면 새 레시피를 담을 수 없어요.`}
            </p>
            <button
              onClick={closeRecipeLimit}
              className="w-full py-3 rounded-xl font-bold mt-5"
              style={{ backgroundColor: C.ember, color: "#FFFFFF" }}
            >
              확인
            </button>
          </div>
        </div>
      )}

      {/* ---------- 작성 중에 공유가 들어왔을 때 안내 ---------- */}
      <div
        aria-hidden={!showShareNotice}
        className="fixed left-0 right-0 mx-auto px-5 py-3 rounded-2xl z-40 text-sm font-bold text-center"
        style={{
          top: 72, width: "fit-content", maxWidth: "88%", pointerEvents: "none",
          backgroundColor: C.ember, color: "#FFFFFF", boxShadow: "0 4px 16px #00000055",
          opacity: showShareNotice ? 1 : 0,
          transform: showShareNotice ? "translateY(0)" : "translateY(-16px)",
          transition: "opacity 0.25s ease, transform 0.25s ease",
        }}
      >
        이 레시피를 마치면 공유한 레시피를 이어서 정리할게요
      </div>

      {/* ---------- 뒤로가기 한번 더 누르면 종료 안내 ---------- */}
      {showExitToast && (
        <div
          className="fixed left-1/2 -translate-x-1/2 flex items-center gap-4 pl-5 pr-7 py-3.5 rounded-2xl z-40"
          style={{ bottom: 100, backgroundColor: C.ember, color: "#FFFFFF", boxShadow: "0 4px 16px #00000055" }}
        >
          <img src={COOKMARK_LOGO} alt="쿡마크 로고" className="shrink-0" style={{ width: 28, height: 28, borderRadius: 8 }} />
          <div className="flex flex-col text-sm font-bold leading-snug">
            <span style={{ whiteSpace: "nowrap" }}>'뒤로' 버튼을 한번 더 누르면</span>
            <span style={{ whiteSpace: "nowrap" }}>종료됩니다.</span>
          </div>
        </div>
      )}

      {/* ---------- 온보딩 슬라이드 (최초 실행 시 1회) ---------- */}
      {(showOnboarding || closingOnboarding) && (() => {
        const ONBOARD_SLIDES = [
          {
            logo: true,
            title: "레시피, 이제 흩어지지 않게",
            body: "유튜브와 인스타그램에서 본 레시피를\n스크린샷 더미 속에 묻지 말고\n쿡마크에 모아두세요.",
          },
          {
            Icon: Link2,
            title: "링크만 붙여넣으면 끝",
            body: "유튜브·인스타 링크를 붙여넣으면\n재료와 조리 순서를\n자동으로 정리해 드려요.",
          },
          {
            Icon: Share2,
            title: "공유 버튼으로 더 빠르게",
            body: "레시피 영상을 보다가\n공유 버튼을 눌러 쿡마크를 선택하면\n바로 저장돼요.",
          },
          {
            Icon: ShoppingCart,
            title: "레시피 보면서\n장보기 목록 완성",
            body: "필요한 재료만 체크해서\n장바구니에 담아보세요.",
          },
        ];
        const slide = ONBOARD_SLIDES[onboardIndex];
        const isFirst = onboardIndex === 0;
        const isLast = onboardIndex === ONBOARD_SLIDES.length - 1;
        const goNext = () => {
          setOnboardDir("next");
          setOnboardIndex((i) => Math.min(i + 1, ONBOARD_SLIDES.length - 1));
        };
        const goPrev = () => {
          setOnboardDir("back");
          setOnboardIndex((i) => Math.max(i - 1, 0));
        };
        return (
          <div
            className={`${closingOnboarding ? "onboard-screen-out" : "onboard-screen-in"} fixed inset-0 ck-shell mx-auto z-50 flex flex-col`}
            style={{ backgroundColor: C.card, touchAction: "pan-y" }}
            onTouchStart={(e) => {
              const t = e.touches[0];
              onboardTouchRef.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
            }}
            onTouchCancel={() => { onboardTouchRef.current = null; }}
            onTouchEnd={(e) => {
              // 좌우로 밀면 앞뒤 슬라이드로 이동해요.
              const start = onboardTouchRef.current;
              onboardTouchRef.current = null;
              if (!start || closingOnboarding) return;
              const dx = e.changedTouches[0].clientX - start.x;
              const dy = e.changedTouches[0].clientY - start.y;
              if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
              if (dx < 0 && !isLast) goNext();
              if (dx > 0 && !isFirst) goPrev();
            }}
          >
            <div className="flex justify-end px-4 pt-4" style={{ minHeight: 60 }}>
              {!isLast && (
                <button
                  onClick={() => closeOnboarding(true)}
                  className="px-3 py-2"
                  style={{ color: C.muted, fontSize: 13.5 }}
                >
                  건너뛰기
                </button>
              )}
            </div>
            <div key={onboardIndex} className={`${onboardDir === "back" ? "onboard-step-back-in" : "onboard-step-in"} flex-1 flex flex-col items-center justify-center px-6 pb-24 text-center`}>
              <div
                className="w-24 h-24 rounded-3xl flex items-center justify-center mb-8 overflow-hidden"
                style={{ backgroundColor: slide.logo ? "transparent" : C.emberSoft }}
              >
                {slide.logo ? (
                  <img src={COOKMARK_LOGO} alt="쿡마크 로고" className="w-full h-full object-cover" style={{ borderRadius: 24 }} />
                ) : (
                  <slide.Icon size={46} color={C.ember} />
                )}
              </div>
              <h1
                style={{ fontFamily: "'Gowun Dodum', sans-serif", fontSize: 21, color: C.paper, lineHeight: 1.45, whiteSpace: "pre-line", wordBreak: "keep-all", overflowWrap: "break-word" }}
              >
                {slide.title}
              </h1>
              <p className="mt-3" style={{ color: C.muted, fontSize: 14.5, lineHeight: 1.65, maxWidth: 300, whiteSpace: "pre-line", wordBreak: "keep-all", overflowWrap: "break-word" }}>
                {slide.body}
              </p>
            </div>

            <div className="flex items-center justify-center gap-1.5" style={{ marginBottom: 56 }}>
              {ONBOARD_SLIDES.map((_, i) => (
                <div
                  key={i}
                  style={{
                    width: i === onboardIndex ? 18 : 6,
                    height: 6,
                    borderRadius: 4,
                    backgroundColor: i === onboardIndex ? C.ember : C.line,
                    transition: "width 0.25s ease, background-color 0.25s ease",
                  }}
                />
              ))}
            </div>

            <div className="flex items-center justify-between px-6 pb-8">
              {!isFirst ? (
                <button
                  onClick={goPrev}
                  className="px-3 py-2 -ml-3"
                  style={{ color: C.muted, fontSize: 14 }}
                >
                  이전
                </button>
              ) : (
                <span />
              )}
              <button
                onClick={() => (isLast ? closeOnboarding(true) : goNext())}
                className="rounded-full font-bold"
                style={{
                  backgroundColor: C.ember,
                  color: C.ink,
                  padding: isLast ? "11px 40px" : "11px 22px",
                  fontSize: 14,
                }}
              >
                {isLast ? "시작하기" : "다음"}
              </button>
            </div>
          </div>
        );
      })()}

      {/* ---------- 코치마크 (+ 버튼 / 재료검색 / 장바구니) ---------- */}
      {(showCoachmark || closingCoachmark) && coachRect && (
        <>
          <div
            className={`${closingCoachmark ? "sheet-backdrop-out" : "sheet-backdrop"} fixed inset-0 ck-shell mx-auto z-40`}
            style={{ backgroundColor: "#00000088" }}
            onClick={advanceCoach}
          />
          <div
            className={`${closingCoachmark ? "" : "coach-ring-in"} absolute z-40`}
            style={{
              top: coachRect.top - 7,
              left: coachRect.left - 7,
              width: coachRect.width + 14,
              height: coachRect.height + 14,
              borderRadius: 18,
              border: `2px solid ${C.ember}`,
              boxShadow: `0 0 0 4px ${C.ember}26`,
              pointerEvents: "none",
              opacity: closingCoachmark ? 0 : 1,
              transition: closingCoachmark ? "opacity 0.2s ease" : undefined,
            }}
          />
          <div
            className={`${closingCoachmark ? "coach-bubble-out" : "coach-bubble-in"} absolute z-40 rounded-2xl p-4`}
            style={{
              width: COACH_STEPS[coachStep].preview ? 240 : 200,
              backgroundColor: C.ink,
              boxShadow: "0 8px 24px #00000030",
              left: Math.min(
                Math.max(
                  coachRect.left + coachRect.width / 2 - (COACH_STEPS[coachStep].preview ? 120 : 100),
                  16
                ),
                (rootRef.current ? rootRef.current.clientWidth : 360) - (COACH_STEPS[coachStep].preview ? 256 : 216)
              ),
              top:
                COACH_STEPS[coachStep].bubble === "top"
                  ? coachRect.top - 118
                  : coachRect.top + coachRect.height + 14,
            }}
          >
            {COACH_STEPS[coachStep].preview && (
              <div className="rounded-xl p-2 mb-2.5" style={{ backgroundColor: C.card, border: `1px solid ${C.line}` }}>
                <div className="flex items-center gap-1 mb-1.5" style={{ fontSize: 10, color: C.turmeric, fontWeight: 700 }}>
                  <Lightbulb size={11} /> 기능 제안
                </div>
                <div className="rounded-lg px-2 py-1 mb-1.5" style={{ backgroundColor: C.ink, fontSize: 10, color: C.muted }}>
                  예: 재료로 레시피 검색하기
                </div>
                <div className="flex items-center gap-1.5 rounded-lg px-2 py-1.5" style={{ backgroundColor: C.ink }}>
                  <div className="w-4 h-4 rounded flex items-center justify-center shrink-0" style={{ backgroundColor: C.emberSoft }}>
                    <ArrowBigUp size={10} color={C.ember} />
                  </div>
                  <span style={{ fontSize: 10, color: C.paper }}>추천 레시피가 있으면 좋겠어요</span>
                </div>
              </div>
            )}
            <p style={{ color: C.paper, fontSize: 13, lineHeight: 1.5, marginBottom: 10, whiteSpace: "pre-line", wordBreak: "keep-all", overflowWrap: "break-word" }}>
              {COACH_STEPS[coachStep].text}
            </p>
            <div className="flex items-center justify-between">
              <span style={{ color: C.muted, fontSize: 11 }}>
                {coachStep + 1} / {COACH_STEPS.length}
              </span>
              <div className="flex items-center gap-1">
                {coachStep > 0 && (
                  <button
                    onClick={retreatCoach}
                    style={{ color: C.muted, padding: "6px 10px", fontSize: 12 }}
                  >
                    이전
                  </button>
                )}
                <button
                  onClick={advanceCoach}
                  className="rounded-full font-bold"
                  style={{ backgroundColor: C.ember, color: C.ink, padding: "6px 14px", fontSize: 12 }}
                >
                  {coachStep === COACH_STEPS.length - 1 ? "확인" : "다음"}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
