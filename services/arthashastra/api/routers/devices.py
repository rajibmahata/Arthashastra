"""/devices: register and remove the Android companion. Device tokens work on ingest only."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Response

from arthashastra.api.deps import Context, CurrentPrincipal, FreshPrincipal, current_principal
from arthashastra.api.schemas.auth import DeviceIn, DeviceListOut, DeviceOut
from arthashastra.security import auth_service

router = APIRouter(prefix="/devices", tags=["devices"], dependencies=[Depends(current_principal)])


@router.get("", response_model=list[DeviceListOut])
async def list_devices(p: CurrentPrincipal, c: Context) -> list[DeviceListOut]:
    return [
        DeviceListOut(
            id=d.id,
            name=name,
            platform=d.platform,
            created_at=d.created_at,
            last_seen_at=d.last_seen_at,
        )
        for d, name in await auth_service.list_devices(c, p.user)
    ]


@router.post("", response_model=DeviceOut, status_code=201)
async def add_device(
    body: DeviceIn, p: FreshPrincipal, c: Context, response: Response
) -> DeviceOut:
    try:
        device, token = await auth_service.add_device(c, p.user, body.name, body.platform)
    except auth_service.TooManyDevices:
        raise HTTPException(409, "Too many devices. Remove one you no longer use") from None
    await c.db.commit()
    response.headers["Cache-Control"] = "no-store"
    return DeviceOut(id=device.id, name=body.name, device_token=token, created_at=device.created_at)


@router.delete("/{device_id}", status_code=204)
async def remove_device(device_id: uuid.UUID, p: CurrentPrincipal, c: Context) -> Response:
    if not await auth_service.remove_device(c, p.user.id, device_id):
        raise HTTPException(404, "Not found")
    await c.db.commit()
    return Response(status_code=204)
