package com.torchapp

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import kotlin.math.roundToInt

internal class ScreenLightOverlay(
    private val context: Context,
    private val onTransparencyChanged: (Int) -> Unit,
    private val onClosed: () -> Unit,
) {
  private val windowManager =
      context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private val windowType =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      } else {
        @Suppress("DEPRECATION")
        WindowManager.LayoutParams.TYPE_PHONE
      }

  private var tintView: android.view.View? = null
  private var tintLayoutParams: WindowManager.LayoutParams? = null
  private var controlsView: LinearLayout? = null
  private var transparencySeekBar: SeekBar? = null
  private var selectedColor = Color.WHITE
  private var transparency = DEFAULT_TRANSPARENCY
  private var transparencyLabel: TextView? = null

  fun show(color: Int, nextTransparency: Int) {
    selectedColor = color
    transparency = nextTransparency.coerceIn(MIN_TRANSPARENCY, MAX_TRANSPARENCY)
    if (tintView == null) {
      try {
        addTintView()
        addControlsView()
      } catch (error: Exception) {
        hide()
        throw error
      }
    }
    updateTint()
    updateTransparencyLabel()
  }

  fun update(color: Int, nextTransparency: Int) {
    selectedColor = color
    transparency = nextTransparency.coerceIn(MIN_TRANSPARENCY, MAX_TRANSPARENCY)
    updateTint()
    updateTransparencyLabel()
    transparencySeekBar?.progress = transparency - MIN_TRANSPARENCY
  }

  fun hide() {
    tintView?.let { view ->
      try {
        windowManager.removeView(view)
      } catch (error: IllegalArgumentException) {
        android.util.Log.w("ScreenLightOverlay", "Tint overlay was already removed.", error)
      }
    }
    controlsView?.let { view ->
      try {
        windowManager.removeView(view)
      } catch (error: IllegalArgumentException) {
        android.util.Log.w("ScreenLightOverlay", "Overlay controls were already removed.", error)
      }
    }
    tintView = null
    tintLayoutParams = null
    controlsView = null
    transparencySeekBar = null
    transparencyLabel = null
  }

  private fun addTintView() {
    val view = android.view.View(context)
    val params =
        WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            windowType,
            tintWindowFlags(),
            tintPixelFormat(),
        )
    params.alpha = tintWindowAlpha()
    windowManager.addView(view, params)
    tintView = view
    tintLayoutParams = params
  }

  private fun addControlsView() {
    val context = this.context
    val panel =
        LinearLayout(context).apply {
          orientation = LinearLayout.VERTICAL
          setPadding(dp(context, 16), dp(context, 10), dp(context, 16), dp(context, 10))
          background =
              GradientDrawable().apply {
            setColor(0xFF191B22.toInt())
                cornerRadius = dp(context, 18).toFloat()
                setStroke(dp(context, 1), 0xFF393C46.toInt())
              }
        }

    val header =
        LinearLayout(context).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
        }
    val title =
        TextView(context).apply {
          text = "READING LIGHT"
          textSize = 11f
          setTextColor(Color.WHITE)
          setTypeface(typeface, Typeface.BOLD)
          letterSpacing = 0.08f
        }
    header.addView(title, LinearLayout.LayoutParams(0, dp(context, 42), 1f))

    val cancel =
        Button(context).apply {
          text = "Cancel"
          isAllCaps = false
          textSize = 13f
          minHeight = dp(context, 42)
          setTextColor(Color.WHITE)
          setOnClickListener {
            hide()
            onClosed()
          }
        }
    header.addView(
        cancel,
        LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            dp(context, 42),
        ),
    )
    panel.addView(header)

    transparencyLabel =
        TextView(context).apply {
          textSize = 12f
          setTextColor(Color.WHITE)
        }
    panel.addView(
        transparencyLabel,
        LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ),
    )

    val seekBar =
        SeekBar(context).apply {
          max = MAX_TRANSPARENCY - MIN_TRANSPARENCY
          progress = transparency - MIN_TRANSPARENCY
          setOnSeekBarChangeListener(
              object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(
                    seekBar: SeekBar?,
                    progress: Int,
                    fromUser: Boolean,
                ) {
                  if (!fromUser) return
                  transparency = MIN_TRANSPARENCY + progress
                  updateTint()
                  updateTransparencyLabel()
                  onTransparencyChanged(transparency)
                }

                override fun onStartTrackingTouch(seekBar: SeekBar?) = Unit

                override fun onStopTrackingTouch(seekBar: SeekBar?) = Unit
              },
          )
        }
    panel.addView(
        seekBar,
        LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(context, 38),
        ),
    )
    transparencySeekBar = seekBar

    val params =
        WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            windowType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
          gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
          x = dp(context, 12)
          y = dp(context, 20)
        }
    windowManager.addView(panel, params)
    controlsView = panel
  }

  private fun updateTint() {
    val view = tintView ?: return
    val params = tintLayoutParams ?: return
    try {
      view.setBackgroundColor(selectedColor)
      view.alpha = 1f
      params.alpha = tintWindowAlpha()
      params.flags = tintWindowFlags()
      params.format = tintPixelFormat()
      windowManager.updateViewLayout(view, params)
    } catch (error: IllegalArgumentException) {
      android.util.Log.e("ScreenLightOverlay", "Could not update the tint overlay window.", error)
      throw error
    }
  }

  private fun tintWindowAlpha(): Float = (100 - transparency) / 100f

  private fun tintWindowFlags(): Int {
    val baseFlags =
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
    return if (transparency == 0) {
      baseFlags
    } else {
      baseFlags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
    }
  }

  private fun tintPixelFormat(): Int =
      if (transparency == 0) PixelFormat.OPAQUE else PixelFormat.TRANSLUCENT

  private fun updateTransparencyLabel() {
    transparencyLabel?.text = "Transparency  $transparency%"
  }

  private fun dp(context: Context, value: Int): Int =
      (value * context.resources.displayMetrics.density).roundToInt()

  private companion object {
    const val MIN_TRANSPARENCY = 0
    const val MAX_TRANSPARENCY = 100
    const val DEFAULT_TRANSPARENCY = 70
  }
}
