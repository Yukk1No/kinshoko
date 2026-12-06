//! 打标的原因换成错误代码：子进程报来的失败（`detail` 是子进程给出的原因）、本机条件不够、
//! 打标中途出的错。调度器组装状态时经 `TaggingProblem` 投影一次。
//! 准备模型与导入模型包的失败也在这里：各阶段的原因平铺成各自的代码，读写本机文件的失败是系统错误。

use crate::error_projection::ErrorKind;
use crate::tagging::{
    DownloadError, Fault, ImportError, PrepareError, RewriteError, Shortfall, TagFailure,
};

project_error!(TagFailure as E {
    detail { BadImage => TaggingBadImage, Crashed => TaggingCrashed, DeviceLost => TaggingDeviceLost }
});

project_error!(Shortfall as E {
    unit { NoGpu => TaggingNoGpu, GpuUnreliable => TaggingGpuUnreliable, NoModel => TaggingNoModel }
    fields {
        VramShort => TaggingVramShort { gpu, need },
        RamShort => TaggingRamShort { need },
    }
});

project_error!(Fault as E {
    cause {
        OriginalUnreadable => TaggingOriginalUnreadable, StartFailed => TaggingStartFailed,
        WriteFailed => TaggingWriteFailed,
    }
    forward { Session }
});

project_error!(DownloadError as E {
    unit { Stopped => DownloadStopped }
    detail { Failed => DownloadFailed, Interrupted => DownloadInterrupted, Io => System }
    field { status: Refused => DownloadRefused }
    fields { Incomplete => DownloadIncomplete { done, total } }
});

project_error!(RewriteError as E {
    detail { Io => System }
    map {
        E::Failed { model, detail } => Self::ModelRewriteFailed {
            model,
            detail: detail.to_string(),
        },
        E::Mismatch { model, .. } => Self::ModelRewriteMismatch { model },
    }
});

project_error!(PrepareError as E {
    detail { DirFailed => ModelDirFailed, Unreadable => ModelUnreadable, Io => System }
    fields {
        ChecksumFailed => ModelChecksumFailed { model },
        TagsChecksumFailed => ModelTagsChecksumFailed { model },
        Incomplete => ModelIncomplete { model },
    }
    forward { Download, Rewrite }
});

project_error!(ImportError as E {
    unit { ManyModels => ModelPackageManyModels, NoModel => ModelPackageNoModel }
    detail {
        Unopenable => ModelPackageUnopenable, NotZip => ModelPackageNotZip,
        Unreadable => ModelPackageUnreadable, DirFailed => ModelDirFailed,
        UnpackFailed => ModelPackageUnpackFailed, InstallFailed => ModelInstallFailed, Io => System,
    }
    fields {
        Unsupported => ModelPackageUnsupported { file },
        Damaged => ModelPackageDamaged { file },
        Incomplete => ModelImportIncomplete { model },
    }
    forward { Rewrite }
    map {
        E::NoTags { file } => Self::ModelPackageNoTags { file: file.into() },
        E::TagsInvalid { file } => Self::ModelPackageTagsInvalid { file: file.into() },
        E::TagsMismatch { file, model } => Self::ModelPackageTagsMismatch { file: file.into(), model },
    }
});
