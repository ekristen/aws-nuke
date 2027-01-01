package global

import (
	"bytes"
	"context"
	"encoding/json"
	"testing"

	"github.com/sirupsen/logrus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/urfave/cli/v3"

	"github.com/ekristen/libnuke/pkg/log"
)

func TestLevelFilterFormatter_Standard(t *testing.T) {
	var buf bytes.Buffer
	logger := logrus.New()
	logger.SetOutput(&buf)
	logger.SetLevel(logrus.InfoLevel)
	logger.SetFormatter(&levelFilterFormatter{
		minLevel: logrus.ErrorLevel,
		inner: &log.CustomFormatter{
			FallbackFormatter: &logrus.TextFormatter{DisableColors: true},
		},
	})

	// Diagnostic info and filter warnings should be suppressed at error level.
	logger.WithField("component", "libnuke").Info("diagnostic info")
	logger.WithFields(logrus.Fields{
		"component": "libnuke",
		"handler":   "Filter",
		"type":      "EC2Instance",
	}).Warn("unable to get property: tag:Name")

	// Errors should still be emitted.
	logger.Error("boom")

	// User-facing println output and resource state lines should still be emitted.
	logger.WithField("_handler", "println").Info("Scan complete: 1 total, 1 nukeable, 0 filtered.")
	logger.WithFields(logrus.Fields{
		"owner":      "us-east-1",
		"type":       "S3Bucket",
		"name":       "my-bucket",
		"state":      "new",
		"state_code": 0,
		"prop:Name":  "my-bucket",
	}).Info("would remove")

	out := buf.String()
	assert.NotContains(t, out, "diagnostic info")
	assert.NotContains(t, out, "unable to get property")
	assert.Contains(t, out, "boom")
	assert.Contains(t, out, "Scan complete: 1 total, 1 nukeable, 0 filtered.")
	assert.Contains(t, out, "would remove")
	assert.Contains(t, out, "my-bucket")
}

func TestLevelFilterFormatter_WarnKeepsWarnings(t *testing.T) {
	var buf bytes.Buffer
	logger := logrus.New()
	logger.SetOutput(&buf)
	logger.SetLevel(logrus.InfoLevel)
	logger.SetFormatter(&levelFilterFormatter{
		minLevel: logrus.WarnLevel,
		inner: &log.CustomFormatter{
			FallbackFormatter: &logrus.TextFormatter{DisableColors: true},
		},
	})

	logger.Info("diagnostic info")
	logger.WithField("handler", "Filter").Warn("unable to get property: tag:Name")
	logger.WithField("_handler", "println").Info("starting scan for resources")

	out := buf.String()
	assert.NotContains(t, out, "diagnostic info")
	assert.Contains(t, out, "unable to get property: tag:Name")
	assert.Contains(t, out, "starting scan for resources")
}

func TestLevelFilterFormatter_JSONStripsHandlerAfterFiltering(t *testing.T) {
	var buf bytes.Buffer
	logger := logrus.New()
	logger.SetOutput(&buf)
	logger.SetLevel(logrus.InfoLevel)
	logger.SetFormatter(&levelFilterFormatter{
		minLevel:     logrus.ErrorLevel,
		inner:        &logrus.JSONFormatter{DisableHTMLEscape: true},
		stripHandler: true,
	})

	logger.WithField("handler", "Filter").Warn("unable to get property: tag:Name")
	logger.WithField("_handler", "println").Info("starting scan for resources")

	require.NotEmpty(t, buf.String())

	var payload map[string]any
	require.NoError(t, json.Unmarshal(buf.Bytes(), &payload))
	assert.Equal(t, "starting scan for resources", payload["msg"])
	assert.NotContains(t, payload, "_handler")
}

func TestBefore_ErrorLevelSuppressesFilterWarningsButKeepsRunOutput(t *testing.T) {
	std := logrus.StandardLogger()
	prevLevel := std.GetLevel()
	prevFormatter := std.Formatter
	prevOut := std.Out
	prevHooks := std.Hooks
	t.Cleanup(func() {
		std.SetLevel(prevLevel)
		std.SetFormatter(prevFormatter)
		std.SetOutput(prevOut)
		std.ReplaceHooks(prevHooks)
	})

	var buf bytes.Buffer
	std.SetOutput(&buf)
	std.ReplaceHooks(make(logrus.LevelHooks))

	cmd := &cli.Command{
		Name:   "test",
		Flags:  Flags(),
		Before: Before,
		Action: func(_ context.Context, _ *cli.Command) error {
			std.WithFields(logrus.Fields{
				"component": "libnuke",
				"handler":   "Filter",
				"type":      "S3Bucket",
			}).Warn("unable to get property: tag:Env")
			std.WithField("_handler", "println").Info("No resource to delete.")
			return nil
		},
	}

	require.NoError(t, cmd.Run(context.Background(), []string{"test", "--log-level", "error"}))

	out := buf.String()
	assert.NotContains(t, out, "unable to get property")
	assert.Contains(t, out, "No resource to delete.")
}

func TestBefore_JSONErrorLevel(t *testing.T) {
	std := logrus.StandardLogger()
	prevLevel := std.GetLevel()
	prevFormatter := std.Formatter
	prevOut := std.Out
	prevHooks := std.Hooks
	t.Cleanup(func() {
		std.SetLevel(prevLevel)
		std.SetFormatter(prevFormatter)
		std.SetOutput(prevOut)
		std.ReplaceHooks(prevHooks)
	})

	var buf bytes.Buffer
	std.SetOutput(&buf)
	std.ReplaceHooks(make(logrus.LevelHooks))

	cmd := &cli.Command{
		Name:   "test",
		Flags:  Flags(),
		Before: Before,
		Action: func(_ context.Context, _ *cli.Command) error {
			std.WithFields(logrus.Fields{
				"component": "libnuke",
				"handler":   "Filter",
				"type":      "S3Bucket",
			}).Warn("unable to get property: tag:Env")
			std.WithField("_handler", "println").Info("No resource to delete.")
			return nil
		},
	}

	require.NoError(t, cmd.Run(context.Background(), []string{"test", "--json", "--log-level", "error"}))

	var payload map[string]any
	require.NoError(t, json.Unmarshal(buf.Bytes(), &payload))
	assert.Equal(t, "No resource to delete.", payload["msg"])
	assert.NotContains(t, payload, "_handler")
}
