import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from sync.gateway import app


class SyncGatewayTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.tabs = "/v1/devices/ed421967-61cf-49db-a8a8-0300557bbb04/tabs"

    def test_rejects_private_fields_and_onion(self):
        with patch("sync.gateway.supabase") as storage:
            for value in [
                [{"url": "https://example.com/", "private": True}],
                [{"url": "http://a.onion/"}],
                [{"url": "https://example.com/?secret=value"}],
            ]:
                self.assertEqual(self.client.put(self.tabs, json=value).status_code, 422)
            storage.assert_not_called()

    def test_requires_explicit_consent_and_forwards_user_scope(self):
        with patch("sync.gateway.supabase") as storage:
            self.assertEqual(self.client.post("/v1/consent", json={}).status_code, 422)
            storage.assert_not_called()
            response = self.client.post("/v1/consent", json={"enabled": True},
                                        headers={"Authorization": "Bearer test-user-token"})
            self.assertEqual(response.status_code, 204)
            self.assertEqual(storage.call_args.args[2], "Bearer test-user-token")
            self.assertEqual(storage.call_args.args[4], {})
            self.assertEqual(response.headers["cache-control"], "no-store")

    def test_unconfigured_gateway_does_not_contact_cloud(self):
        with patch.dict("os.environ", {"ZOVIK_SYNC_SUPABASE_URL": "", "ZOVIK_SYNC_SUPABASE_KEY": ""}):
            self.assertEqual(self.client.get(self.tabs).status_code, 503)
