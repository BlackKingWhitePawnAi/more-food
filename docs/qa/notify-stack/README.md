# Notify Liquid Glass: production browser evidence

Synthetic recipe editor data only, no personal catalogue or user recordings.
Screenshots are from production build of `09d72dd320ece0916fb27c20068b9d8f8ed561fe`,
Chromium for Testing 161, 430×1000, light/dark. Three independent validation
messages are visible in newest-to-oldest order, inside the active native modal.
The catalogue autocomplete intentionally remains usable while the notification
surface does not intercept clicks on fields.

[Light](light.png) · [Dark](dark.png)

The final integrated production tests regenerate screenshots at the same
synthetic entry point, with motion settled, and additionally check 320–430 px,
200% text, landscape, blur fallback, nested Question, actual successful save,
and navigation. These files are preliminary visual evidence, not a claim that
the final commit has been deployed.
