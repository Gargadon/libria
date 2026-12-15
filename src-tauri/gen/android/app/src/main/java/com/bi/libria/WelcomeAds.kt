package com.bi.libria

import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import com.google.android.ump.ConsentInformation
import com.google.android.ump.ConsentRequestParameters
import com.google.android.ump.UserMessagingPlatform

/** The loaded banner occupies its own space below the welcome screen. */
internal class WelcomeAds(private val activity: MainActivity) {
    private val consent by lazy { UserMessagingPlatform.getConsentInformation(activity) }
    private var consentChecked = false
    private var checkingConsent = false
    private var ready = false
    private var initializing = false
    private var visible = false
    private var disposed = false
    private var banner: AdView? = null
    private var requestedWidth = 0
    private var footer: LinearLayout? = null
    private var body: View? = null
    private var privacy: Button? = null
    private var explanation: TextView? = null
    private val resizeListener = View.OnLayoutChangeListener { _, left, _, right, _, oldLeft, _, oldRight, _ ->
        if (right - left != oldRight - oldLeft) loadBanner()
    }

    fun setVisible(show: Boolean) {
        if (disposed || BuildConfig.ADMOB_BANNER_ID.isEmpty() || visible == show) return
        visible = show
        if (!show) {
            removeFooter()
            return
        }

        val content = activity.findViewById<FrameLayout>(android.R.id.content)
        body = content.getChildAt(0)
        if (body?.layoutParams !is FrameLayout.LayoutParams) return
        val panel = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            visibility = View.GONE
        }
        footer = panel
        content.addView(panel, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        panel.addOnLayoutChangeListener { _, _, top, _, bottom, _, _, _, _ ->
            if (footer === panel) reserveSpace(if (panel.visibility == View.VISIBLE) bottom - top else 0)
        }
        explanation = TextView(activity).apply {
            setText(R.string.admob_explanation)
            gravity = Gravity.CENTER
            visibility = View.GONE
        }.also { panel.addView(it) }
        privacy = Button(activity).apply {
            setText(R.string.admob_privacy)
            visibility = View.GONE
            setOnClickListener {
                UserMessagingPlatform.showPrivacyOptionsForm(activity) {
                    clearBanner()
                    applyConsent()
                }
            }
        }.also { panel.addView(it) }
        content.addOnLayoutChangeListener(resizeListener)

        if (consentChecked) {
            applyConsent()
            return
        }
        if (checkingConsent) return
        checkingConsent = true
        consent.requestConsentInfoUpdate(
            activity,
            ConsentRequestParameters.Builder().build(),
            {
                if (visible && !disposed) {
                    UserMessagingPlatform.loadAndShowConsentFormIfRequired(activity) { finishConsentCheck() }
                } else {
                    checkingConsent = false
                }
            },
            { finishConsentCheck() }
        )
    }

    private fun finishConsentCheck() {
        checkingConsent = false
        consentChecked = true
        applyConsent()
    }

    private fun applyConsent() {
        if (disposed || !visible) return
        privacy?.visibility = if (consent.privacyOptionsRequirementStatus ==
            ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED) View.VISIBLE else View.GONE
        refreshFooter()
        if (!consent.canRequestAds()) return
        if (ready) {
            loadBanner()
        } else if (!initializing) {
            initializing = true
            Thread {
                MobileAds.initialize(activity) {
                    activity.runOnUiThread {
                        ready = true
                        loadBanner()
                    }
                }
            }.start()
        }
    }

    private fun loadBanner() {
        val panel = footer ?: return
        if (!visible || disposed || !ready || !consent.canRequestAds()) return
        val content = panel.parent as? FrameLayout ?: return
        val density = content.resources.displayMetrics.density
        val width = ((content.width - content.paddingLeft - content.paddingRight) / density).toInt()
        if (width < 200 || width == requestedWidth) return
        clearBanner()
        requestedWidth = width
        val ad = AdView(activity).apply {
            adUnitId = BuildConfig.ADMOB_BANNER_ID
            setAdSize(AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, width))
            visibility = View.GONE
        }
        banner = ad
        panel.addView(ad, 0)
        ad.adListener = object : AdListener() {
            override fun onAdLoaded() {
                if (banner !== ad || !visible) return
                ad.visibility = View.VISIBLE
                explanation?.visibility = View.VISIBLE
                refreshFooter()
            }

            override fun onAdFailedToLoad(error: LoadAdError) {
                if (banner !== ad) return
                clearBanner()
                // Wait until the next welcome visit or width change before retrying.
                requestedWidth = width
                refreshFooter()
            }
        }
        ad.loadAd(AdRequest.Builder().build())
    }

    private fun refreshFooter() {
        val show = banner?.visibility == View.VISIBLE || privacy?.visibility == View.VISIBLE
        footer?.visibility = if (show) View.VISIBLE else View.GONE
        if (!show) reserveSpace(0)
    }

    private fun reserveSpace(height: Int) {
        val view = body ?: return
        val params = view.layoutParams as? FrameLayout.LayoutParams ?: return
        if (params.bottomMargin == height) return
        params.bottomMargin = height
        view.layoutParams = params
    }

    private fun clearBanner() {
        banner?.let {
            footer?.removeView(it)
            it.destroy()
        }
        banner = null
        requestedWidth = 0
        explanation?.visibility = View.GONE
    }

    private fun removeFooter() {
        clearBanner()
        reserveSpace(0)
        footer?.let { panel ->
            (panel.parent as? FrameLayout)?.let { content ->
                content.removeOnLayoutChangeListener(resizeListener)
                content.removeView(panel)
            }
        }
        footer = null
        body = null
        explanation = null
        privacy = null
    }

    fun pause() { banner?.pause() }
    fun resume() { banner?.resume() }
    fun destroy() {
        disposed = true
        removeFooter()
    }
}
