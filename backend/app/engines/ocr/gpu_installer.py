"""PaddlePaddle GPU package detection and NVIDIA hardware inspection utilities."""

from __future__ import annotations

import importlib.metadata
import subprocess
import sys
from typing import Any, Dict


def detect_nvidia_gpu() -> tuple[bool, str]:
    """Detect whether an NVIDIA GPU is present via nvidia-smi."""
    try:
        kwargs: Dict[str, Any] = {
            "capture_output": True,
            "text": True,
            "timeout": 4,
        }
        if sys.platform == "win32":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)

        proc = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
            **kwargs,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            first_line = proc.stdout.strip().splitlines()[0].strip()
            return True, first_line
    except Exception:
        pass
    return False, ""


def is_paddle_gpu_installed() -> bool:
    """Return True if paddlepaddle-gpu package is installed in the active environment."""
    try:
        importlib.metadata.distribution("paddlepaddle-gpu")
        return True
    except importlib.metadata.PackageNotFoundError:
        pass
    try:
        import paddle  # type: ignore

        return bool(paddle.is_compiled_with_cuda())
    except Exception:
        return False


def get_paddle_gpu_status() -> Dict[str, Any]:
    """Return comprehensive GPU readiness status for the frontend UI."""
    installed = is_paddle_gpu_installed()
    has_gpu, gpu_name = detect_nvidia_gpu()

    cuda_compiled = False
    if "paddle" in sys.modules:
        try:
            cuda_compiled = bool(sys.modules["paddle"].is_compiled_with_cuda())
        except Exception:
            cuda_compiled = False
    else:
        cuda_compiled = installed

    return {
        "gpu_installed": installed,
        "cuda_ready": bool(installed and cuda_compiled),
        "has_nvidia_gpu": has_gpu,
        "gpu_name": gpu_name,
        "mirror_label": "百度飞桨国内源 (cu118)",
    }
