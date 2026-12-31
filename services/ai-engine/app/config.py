"""Service configuration — all values come from the environment."""
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "development"
    ai_engine_host: str = "0.0.0.0"
    ai_engine_port: int = 8000
    ai_engine_api_key: str = ""
    log_level: str = "info"


settings = Settings()
