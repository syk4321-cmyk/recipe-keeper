package sym.cookmark.app;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareReceiverPlugin.class);
        // 시스템이 화면을 되살린 경우에는 이미 처리한 공유가 다시 들어오므로 비워둬요.
        if (savedInstanceState != null && getIntent() != null && Intent.ACTION_SEND.equals(getIntent().getAction())) {
            setIntent(new Intent(Intent.ACTION_MAIN));
        }
        super.onCreate(savedInstanceState);
    }
}
