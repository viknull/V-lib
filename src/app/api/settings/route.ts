import { NextRequest, NextResponse } from 'next/server';
import { readerSettingsService } from '@/services/readerSettingsService';
import { requireAuth } from '@/libs/requireAuth';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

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
  } catch (error) {
    console.error('Get settings error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (auth instanceof NextResponse) return auth;

    const body = await request.json();
    readerSettingsService.updateSettings(auth.userId, body);

    const updatedSettings = readerSettingsService.getSettings(auth.userId);
    return NextResponse.json({ settings: updatedSettings });
  } catch (error) {
    console.error('Update settings error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
