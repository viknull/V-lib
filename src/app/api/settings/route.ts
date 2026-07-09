import { NextResponse } from 'next/server';
import { readerSettingsService } from '@/services/readerSettingsService';
import { withAuth } from '@/libs/apiResponse';

export const GET = withAuth((_request, { auth }) => {
  const settings = readerSettingsService.getSettings(auth.userId);
  return NextResponse.json({
    settings: settings || {
      scrolledMode: false,
      theme: 'light',
      fontSize: 16,
      lineHeight: 1.5,
      marginSize: 20,
      textAlign: 'justify',
      hyphenation: false,
    },
  });
}, { logLabel: 'Get settings error:' });

export const PUT = withAuth(async (request, { auth }) => {
  const body = await request.json();
  readerSettingsService.updateSettings(auth.userId, body);

  const updatedSettings = readerSettingsService.getSettings(auth.userId);
  return NextResponse.json({ settings: updatedSettings });
}, { logLabel: 'Update settings error:' });
