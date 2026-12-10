import torch


def main() -> None:
    cuda_available = torch.cuda.is_available()
    gpu_name = torch.cuda.get_device_name(0) if cuda_available else "None (CPU fallback)"

    print(f"torch version: {torch.__version__}")
    print(f"torch.cuda.is_available(): {cuda_available}")
    print(f"GPU name: {gpu_name}")


if __name__ == "__main__":
    main()
