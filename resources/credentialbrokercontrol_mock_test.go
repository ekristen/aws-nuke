package resources

import (
	"errors"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"

	credentialbrokertypes "github.com/aws/aws-sdk-go-v2/service/credentialbrokercontrol/types"
	"github.com/aws/smithy-go"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

// credentialBrokerUnsupportedOpts are lister options for a region Credential Broker isn't in.
var credentialBrokerUnsupportedOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "me-central-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// testCBError wraps a service error the way the SDK client returns it.
func testCBError(operation string, err error) error {
	return &smithy.OperationError{
		ServiceID:     "CredentialBroker Control",
		OperationName: operation,
		Err:           err,
	}
}

func testCBNotFound(operation string) error {
	return testCBError(operation, &credentialbrokertypes.ResourceNotFoundException{Message: ptr.String("not found")})
}

func testCBConflict(operation string) error {
	return testCBError(operation, &credentialbrokertypes.ConflictException{
		Message: ptr.String("conflict"),
		Reason:  credentialbrokertypes.ConflictExceptionReasonResourceStateConflict,
	})
}

func testCBAccessDenied(operation string) error {
	return testCBError(operation, &credentialbrokertypes.AccessDeniedException{Message: ptr.String("denied")})
}

func testCBThrottled(operation string) error {
	return testCBError(operation, &credentialbrokertypes.ThrottlingException{Message: ptr.String("slow down")})
}

func Test_Mock_CredentialBroker_IsSupportedRegion(t *testing.T) {
	cb := &CredentialBroker{}

	// Every region the service is in must be listed, or resources there would be skipped silently.
	supported := []string{
		"us-east-1", "us-east-2", "us-west-1", "us-west-2",
		"af-south-1",
		"ap-east-1", "ap-east-2", "ap-northeast-1", "ap-northeast-2", "ap-northeast-3", "ap-south-1", "ap-south-2",
		"ap-southeast-1", "ap-southeast-2", "ap-southeast-3", "ap-southeast-4", "ap-southeast-5", "ap-southeast-6",
		"ca-central-1", "ca-west-1",
		"eu-central-1", "eu-central-2", "eu-north-1", "eu-south-1", "eu-south-2", "eu-west-1", "eu-west-2", "eu-west-3",
		"il-central-1",
		"mx-central-1",
		"sa-east-1",
	}
	for _, region := range supported {
		assert.True(t, cb.IsSupportedRegion(region), region)
	}

	unsupported := []string{
		"me-central-1", "me-south-1", "us-gov-east-1", "us-gov-west-1", "cn-north-1", "cn-northwest-1", "global", "",
	}
	for _, region := range unsupported {
		assert.False(t, cb.IsSupportedRegion(region), region)
	}
}

func Test_Mock_CredentialBroker_DeletionRecord(t *testing.T) {
	a := assert.New(t)

	deleteErr := errors.New("delete failed")
	d := &credentialBrokerDeletion{}

	a.ErrorIs(d.record(deleteErr), deleteErr)
	a.False(d.holding)
	a.ErrorIs(d.removeErr, deleteErr)

	hold := liberrors.ErrHoldResource("settling")
	a.Equal(hold, d.record(hold))
	a.True(d.holding)
	a.NoError(d.removeErr)

	a.NoError(d.record(nil))
	a.False(d.holding)
	a.NoError(d.removeErr)
}

func Test_Mock_CredentialBroker_DeletionBegin(t *testing.T) {
	a := assert.New(t)

	d := &credentialBrokerDeletion{}
	for range credentialBrokerMaxDeleteAttempts {
		a.NoError(d.begin("thing"))
		d.started()
	}

	a.ErrorContains(d.begin("thing"), "thing deletion did not complete after 3 attempts")
}

// Not-found reads are capped on their own count of reads in a row, which a read with a status or an
// accepted delete restarts. The checks count doesn't cap them.
func Test_Mock_CredentialBroker_DeletionWaitNotFound(t *testing.T) {
	a := assert.New(t)

	gone := testCBNotFound("GetThing")
	var wait liberrors.ErrWaitResource

	d := &credentialBrokerDeletion{}
	d.started()

	for range credentialBrokerMaxChecks - 1 {
		a.NoError(d.wait("thing", "", gone))
	}

	// A read with a status restarts the count.
	a.True(errors.As(d.wait("thing", string(credentialbrokertypes.StatusDeleting), nil), &wait))
	a.Equal(credentialBrokerMaxChecks, d.checks)

	// Past the checks cap, a not-found read still returns nil, so libnuke lists the resources again.
	for range credentialBrokerMaxChecks {
		a.NoError(d.wait("thing", "", gone))
	}

	err := d.wait("thing", "", gone)
	a.EqualError(err, "thing is not found but still listed after 60 checks")
	a.False(errors.As(err, &wait))

	// An accepted delete restarts the count too.
	d.started()
	a.NoError(d.wait("thing", "", gone))
}
