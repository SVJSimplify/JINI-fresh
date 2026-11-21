package dev.jini.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import dev.jini.app.ui.JiniApp
import dev.jini.app.ui.JiniTheme

class MainActivity : ComponentActivity() {
    private val vm: JiniViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            JiniTheme { JiniApp(vm) }
        }
    }
}
