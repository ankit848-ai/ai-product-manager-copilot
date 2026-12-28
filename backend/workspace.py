"""Workspace ids. Express checks membership, and every query here stays inside one id."""

from pydantic import Field

WORKSPACE = Field(pattern=r"^[a-f0-9]{24}$")
OPTIONAL_WORKSPACE = Field(default="", pattern=r"^[a-f0-9]{24}$|^$")
