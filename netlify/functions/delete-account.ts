import * as admin from "firebase-admin";

// 회원 탈퇴 / 게스트 데이터 삭제
// 앱이 보낸 Firebase ID 토큰으로 본인 확인 → Firestore users/{uid} 아래 전체 삭제
// → Firebase 인증 계정 삭제. 앱에서 직접 계정을 지우면 "최근 로그인 필요" 오류가
// 날 수 있어서 관리자 권한(서비스 계정)으로 서버에서 처리한다.

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function getFirebaseAdmin(): admin.app.App {
  if (admin.apps.length > 0) {
    return admin.app();
  }

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (!raw) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY is not configured");
  }

  const serviceAccount = JSON.parse(raw);
  return admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  if (!process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
    console.error("FIREBASE_SERVICE_ACCOUNT_KEY is not configured");
    return jsonResponse(
      { error: "탈퇴 기능이 아직 설정되지 않았어요. 문의하기로 알려주세요." },
      503,
    );
  }

  const authHeader = request.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return jsonResponse({ error: "로그인 정보가 없어요. 다시 로그인해 주세요." }, 401);
  }

  let uid: string;
  try {
    getFirebaseAdmin();
    const decoded = await admin.auth().verifyIdToken(match[1]);
    uid = decoded.uid;
  } catch (error) {
    console.error("delete-account: token verification failed", {
      message: error instanceof Error ? error.message : "unknown error",
    });
    return jsonResponse({ error: "로그인 확인에 실패했어요. 다시 로그인한 뒤 시도해 주세요." }, 401);
  }

  try {
    // 1) Firestore: users/{uid} 문서와 그 아래 하위 컬렉션(data/*) 전체 삭제
    //    레시피(사진 포함)·폴더·장보기 목록·검색어·쿠키 대화·투표 기록·채팅 횟수가 모두 여기 있음
    const db = admin.firestore();
    await db.recursiveDelete(db.doc(`users/${uid}`));

    // 2) Firebase 인증 계정 삭제 (이미 없으면 성공으로 간주)
    try {
      await admin.auth().deleteUser(uid);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code !== "auth/user-not-found") {
        throw error;
      }
    }

    console.log("delete-account: completed");
    return jsonResponse({ ok: true });
  } catch (error) {
    console.error("delete-account: deletion failed", {
      message: error instanceof Error ? error.message : "unknown error",
    });
    return jsonResponse({ error: "삭제 처리에 실패했어요. 잠시 후 다시 시도해 주세요." }, 502);
  }
}
