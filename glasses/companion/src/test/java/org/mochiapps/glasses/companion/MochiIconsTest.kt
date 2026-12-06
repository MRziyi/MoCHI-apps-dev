package org.mochiapps.glasses.companion

import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.VectorPath
import org.junit.Assert.assertTrue
import org.junit.Test

class MochiIconsTest {
    /** Every copied icon builds: its path data parses into drawing commands on the 24-unit grid. */
    @Test
    fun everyIconParses() {
        val getters = MochiIcons::class.java.declaredMethods.filter { it.name.startsWith("get") && it.parameterCount == 0 && it.returnType == ImageVector::class.java }
        assertTrue("found ${getters.size} icons", getters.size > 60)
        for (getter in getters) {
            val icon = getter.invoke(MochiIcons) as ImageVector
            assertTrue(icon.name, icon.viewportWidth == 24f && icon.viewportHeight == 24f)
            val paths = (0 until icon.root.size).map { icon.root[it] }.filterIsInstance<VectorPath>()
            assertTrue(icon.name, paths.isNotEmpty() && paths.all { it.pathData.size > 2 })
        }
    }
}
