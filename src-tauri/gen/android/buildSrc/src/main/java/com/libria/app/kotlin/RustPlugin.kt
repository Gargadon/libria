import com.android.build.api.dsl.ApplicationExtension
import org.gradle.api.DefaultTask
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure
import org.gradle.kotlin.dsl.get

const val TASK_GROUP = "rust"

open class Config {
    lateinit var rootDirRel: String
}

open class RustPlugin : Plugin<Project> {
    private lateinit var config: Config

    override fun apply(project: Project) = with(project) {
        config = extensions.create("rust", Config::class.java)

        val targets = listOf("aarch64" to "Arm64", "x86_64" to "X86_64")

        extensions.configure<ApplicationExtension> {
            @Suppress("UnstableApiUsage")
            flavorDimensions.add("abi")
            productFlavors {
                create("universal") {
                    dimension = "abi"
                    ndk {
                        abiFilters += listOf("arm64-v8a", "x86_64")
                    }
                }
            }
        }

        val frontend = tasks.register("prepareLibriaFrontend", org.gradle.api.tasks.Exec::class.java) {
            workingDir(rootProject.projectDir.resolve("../../.."))
            commandLine("node", "scripts/android.mjs", "frontend")
        }

        afterEvaluate {
            for (profile in listOf("debug", "release")) {
                val profileCapitalized = profile.replaceFirstChar { it.uppercase() }
                val buildTask = tasks.maybeCreate(
                    "rustBuildUniversal$profileCapitalized",
                    DefaultTask::class.java
                ).apply {
                    group = TASK_GROUP
                    description = "Build dynamic library in $profile mode for all targets"
                }

                tasks["mergeUniversal${profileCapitalized}JniLibFolders"].dependsOn(buildTask)
                tasks.named("compileUniversal${profileCapitalized}Kotlin").configure { dependsOn(buildTask) }

                for ((targetName, targetArch) in targets) {
                    val targetBuildTask = project.tasks.register(
                        "rustBuild$targetArch$profileCapitalized",
                        BuildTask::class.java
                    ) {
                        dependsOn(frontend)
                        group = TASK_GROUP
                        description = "Build dynamic library in $profile mode for $targetArch"
                        rootDirRel = config.rootDirRel
                        projectDir = project.projectDir.path
                        target = targetName
                        release = profile == "release"
                    }

                    buildTask.dependsOn(targetBuildTask)
                }
            }
        }
    }
}
