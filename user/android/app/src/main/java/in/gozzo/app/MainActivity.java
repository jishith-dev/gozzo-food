package in.gozzo.app;

import android.os.Bundle;
import android.view.ViewGroup;
import android.widget.ImageView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        ImageView splash = new ImageView(this);
        splash.setImageResource(R.drawable.splash);
        splash.setScaleType(ImageView.ScaleType.CENTER_CROP);
        splash.setClickable(true);
        addContentView(splash, new ViewGroup.LayoutParams(-1, -1));
        splash.postDelayed(() -> ((ViewGroup) splash.getParent()).removeView(splash), 2000);
    }
}