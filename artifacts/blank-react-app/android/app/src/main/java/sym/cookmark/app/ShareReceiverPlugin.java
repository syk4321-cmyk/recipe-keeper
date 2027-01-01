package sym.cookmark.app;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 유튜브·인스타그램 등의 공유 목록에서 쿡마크를 고르면 전달되는 글자(링크)를 웹 화면으로 넘겨줘요.
 * 앱이 꺼져 있다가 켜질 때도 이 메서드가 불려요(BridgeActivity.load가 onNewIntent를 호출).
 * 화면이 아직 준비되지 않았으면 보관했다가, 웹이 듣기 시작할 때 전달해요(retainUntilConsumed).
 */
@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiverPlugin extends Plugin {

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        // 최근 앱 목록에서 다시 열었을 때 예전 공유가 또 처리되지 않도록 막아요.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;

        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null || text.toString().trim().isEmpty()) return;

        JSObject data = new JSObject();
        data.put("text", text.toString().trim());
        notifyListeners("shareReceived", data, true);
    }
}
